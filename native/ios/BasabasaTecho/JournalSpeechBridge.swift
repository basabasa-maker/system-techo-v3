import WebKit
import UIKit

/// Registered only in WebKit's isolated client world. Page JS cannot manufacture
/// a user-gesture assertion or invoke the native start handler directly.
@MainActor final class JournalSpeechBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "systemTechoJournalSpeech"
    private let location: AppLocation
    private weak var webView: WKWebView?
    private let allowed: () -> Bool
    private var engineStorage: AnyObject?
    private var owner: String?
    private var preparing = false
    private var startTask: Task<Void, Never>?
    init(location: AppLocation, allowed: @escaping () -> Bool) { self.location = location; self.allowed = allowed }
    func install(on configuration: WKWebViewConfiguration) {
        let controller = configuration.userContentController
        controller.addScriptMessageHandler(self, contentWorld: .defaultClient, name: Self.name)
        controller.addUserScript(WKUserScript(source: Self.isolatedScript, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .defaultClient))
        controller.addUserScript(WKUserScript(source: Self.pageScript, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    func attach(_ webView: WKWebView) { self.webView = webView }
    func stop(reason: String) {
        startTask?.cancel()
        if #available(iOS 26.0, *), let engine = engineStorage as? JournalSpeechEngine { engine.stop(reason: reason) }
    }
    func detach() {
        stop(reason: "navigation")
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: Self.name, contentWorld: .defaultClient)
        webView = nil
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard allowed(), message.webView === webView, let current = webView?.url, location.isApp(current),
              let frameURL = message.frameInfo.request.url, location.isApp(frameURL), !location.isTransfer(frameURL),
              location.matchesOrigin(scheme: origin.protocol, host: origin.host, port: origin.port),
              let body = message.body as? [String: Any], let action = body["action"] as? String,
              let documentID = body["documentId"] as? String else { replyHandler(nil, "invalid_origin"); return }
        guard #available(iOS 26.0, *) else {
            if action == "capabilities" { replyHandler(["available": false, "code": "unsupported_os", "onDevice": true], nil) }
            else { replyHandler(nil, "unsupported_os") }; return
        }
        if action == "capabilities" {
            Task { replyHandler(await JournalSpeechEngine.capabilities(), nil) }; return
        }
        if action == "prepare" {
            guard owner == nil, !preparing, UIApplication.shared.applicationState == .active else { replyHandler(nil, "busy_or_inactive"); return }
            preparing = true
            Task { [weak self] in
                defer { self?.preparing = false }
                do { replyHandler(try await JournalSpeechEngine.prepareModel(), nil) }
                catch { replyHandler(nil, (error as? JournalSpeechEngine.Failure)?.code ?? "model_install_failed") }
            }; return
        }
        guard let id = body["requestId"] as? String, id.range(of: "^[A-Za-z0-9_-]{1,100}$", options: .regularExpression) != nil else { replyHandler(nil, "invalid_request"); return }
        if action == "stop" {
            guard owner == documentID + ":" + id else { replyHandler(nil, "not_owner"); return }
            startTask?.cancel()
            (engineStorage as? JournalSpeechEngine)?.stop(); replyHandler(["ok": true], nil); return
        }
        guard action == "start", owner == nil, !preparing, UIApplication.shared.applicationState == .active else { replyHandler(nil, "busy_or_inactive"); return }
        owner = documentID + ":" + id
        if engineStorage == nil { engineStorage = JournalSpeechEngine() }
        let engine = engineStorage as! JournalSpeechEngine
        let frame = message.frameInfo
        startTask = Task { [weak self] in
            do {
                try await engine.start(id: id) { [weak self] event in
                    guard let self else { return }
                    self.deliver(event, documentID: documentID, frame: frame)
                    if event["type"] as? String == "final" { self.owner = nil }
                }
                replyHandler(["ok": true], nil)
            } catch { self?.owner = nil; replyHandler(nil, (error as? JournalSpeechEngine.Failure)?.code ?? "start_failed") }
        }
    }
    private func deliver(_ event: [String: Any], documentID: String, frame: WKFrameInfo) {
        guard let webView, let bytes = try? JSONSerialization.data(withJSONObject: ["documentId": documentID, "event": event]),
              let json = String(data: bytes, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__sthSpeechDeliver?.(\(json));", in: frame, in: .defaultClient, completionHandler: nil)
    }
    static let isolatedScript = #"""
    (()=>{
      const documentId=crypto.randomUUID();
      window.__sthSpeechDeliver=payload=>{if(payload.documentId===documentId)document.dispatchEvent(new CustomEvent('sth-speech-event',{detail:JSON.stringify(payload.event)}))};
      document.addEventListener('sth-speech-request',async event=>{
        let request;try{request=JSON.parse(event.detail)}catch{return}
        if(!request||!['capabilities','prepare','start','stop'].includes(request.action))return;
        const respond=(value,error)=>document.dispatchEvent(new CustomEvent('sth-speech-reply',{detail:JSON.stringify({token:request.token,value,error})}));
        if(['start','prepare'].includes(request.action)&&!navigator.userActivation.isActive){respond(null,'gesture_required');return}
        try{const value=await window.webkit.messageHandlers.systemTechoJournalSpeech.postMessage({action:request.action,requestId:request.requestId,documentId});respond(value,null)}catch(error){respond(null,String(error))}
      });
      addEventListener('pagehide',()=>{window.webkit.messageHandlers.systemTechoJournalSpeech.postMessage({action:'stop',requestId:window.__sthSpeechActiveId,documentId}).catch(()=>{})});
      document.addEventListener('sth-speech-request',event=>{try{const r=JSON.parse(event.detail);if(r.action==='start'&&navigator.userActivation.isActive)window.__sthSpeechActiveId=r.requestId}catch{}});
    })();
    """#
    static let pageScript = #"""
    (()=>{
      const pending=new Map();
      const call=(action,requestId)=>new Promise((resolve,reject)=>{const token=crypto.randomUUID();pending.set(token,{resolve,reject});document.dispatchEvent(new CustomEvent('sth-speech-request',{detail:JSON.stringify({token,action,requestId})}))});
      document.addEventListener('sth-speech-reply',event=>{try{const r=JSON.parse(event.detail),p=pending.get(r.token);if(!p)return;pending.delete(r.token);r.error?p.reject(new Error(r.error)):p.resolve(r.value)}catch{}});
      document.addEventListener('sth-speech-event',event=>{try{window.dispatchEvent(new CustomEvent('system-techo-journal-speech',{detail:JSON.parse(event.detail)}))}catch{}});
      Object.defineProperty(window,'__sthJournalSpeech',{value:Object.freeze({capabilities:()=>call('capabilities'),prepare:()=>call('prepare'),start:id=>call('start',id),stop:id=>call('stop',id)}),writable:false});
    })();
    """#
}
