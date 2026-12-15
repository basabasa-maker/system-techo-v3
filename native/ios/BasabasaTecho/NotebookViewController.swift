import UIKit
import WebKit
import UniformTypeIdentifiers
import CryptoKit

final class NotebookViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply, UIDocumentPickerDelegate {
    private let location: AppLocation
    private var webView: WKWebView!
    private var storeID: UUID
    private var staging: Bool
    private var selectedFileHash: String?
    private weak var pickerSourceView: WKWebView?
    private var pickerReply: ((Any?, String?) -> Void)?
    private let controls = UIButton(type: .system)
    private let statusPanel = UIStackView()
    private let statusText = UILabel()
    private let retryButton = UIButton(type: .system)
    private var screenHidden = true
    private var startup = StartupReadiness()
    private var initialNavigationComplete: Bool { startup.isReady }
    private var currentNavigation: WKNavigation?
    private let supersededNavigations = NSHashTable<WKNavigation>.weakObjects()
    private var readinessPollTask: DispatchWorkItem?
    private var readinessEvaluationID: UUID?
    private var readinessTask: DispatchWorkItem?
    private var fixtureNetworkReady = false
    private var queuedFixtureURL: URL?
    private var nativeFirstUse: UIView?
    private var lastLayoutSignature: String?
    #if DEBUG
    private var geometryCheckpoint = 0
    private var geometryRequestSequence = 0
    #endif
    private lazy var downloads = DownloadCoordinator(location: location, share: { [weak self] url, finished in
        guard let self, self.presentedViewController == nil else { return false }
        let activity = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        activity.popoverPresentationController?.sourceView = self.controls
        activity.popoverPresentationController?.sourceRect = self.controls.bounds
        activity.completionWithItemsHandler = { _, _, _, _ in finished() }
        self.present(activity, animated: true); return true
    }, failure: { [weak self] in
        guard let self, self.presentedViewController == nil else { return }
        let alert = UIAlertController(title: "ファイルを保存できませんでした", message: "サイズを確認できる64MB以内のファイルを選んでください。原稿や保存済みの記録は変更していません。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "閉じる", style: .default)); self.present(alert, animated: true)
    })
    private lazy var journalSpeech = JournalSpeechBridge(location: location, allowed: { [weak self] in self?.staging == false })
    private let activeStoreKey: String
    private static let maximumFileBytes = 64 * 1024 * 1024

    init(location: AppLocation) {
        self.location = location
        if location.isFixture {
            let scopeHash = SHA256.hash(data: Data(location.base.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
            activeStoreKey = "native.fixture.activeWebsiteDataStoreID.v1." + scopeHash
        } else { activeStoreKey = "native.activeWebsiteDataStoreID.v1" }
        #if DEBUG
        let freshFixture = location.isFixture && ProcessInfo.processInfo.environment["BASABASA_TEST_FRESH_STORE"] == "1"
        #else
        let freshFixture = false
        #endif
        if !freshFixture, let saved = UserDefaults.standard.string(forKey: activeStoreKey), let uuid = UUID(uuidString: saved) {
            storeID = uuid; staging = false
        } else { storeID = UUID(); staging = true }
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("Use init(location:)") }
    override var prefersStatusBarHidden: Bool { screenHidden }
    override var prefersHomeIndicatorAutoHidden: Bool { screenHidden }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .all }

    override func viewDidLoad() {
        super.viewDidLoad(); view.backgroundColor = UIColor(red: 0.12, green: 0.23, blue: 0.37, alpha: 1)
        makeWebView(); makeStatus(); makeControls()
        if location.isFixture { installFixtureNetworkBoundary() }
        if staging { showFirstUse() } else { load(location.base) }
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated); setNeedsStatusBarAppearanceUpdate(); setNeedsUpdateOfHomeIndicatorAutoHidden()
        layoutWebSurface(reason: "view-appeared", force: true)
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutWebSurface(reason: "view-layout")
    }
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        layoutWebSurface(reason: "safe-area", force: true)
    }
    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: { [weak self] _ in
            self?.view.setNeedsLayout()
            self?.layoutWebSurface(reason: "transition", force: true)
        }, completion: { [weak self] _ in
            self?.layoutWebSurface(reason: "transition-completed", force: true)
        })
    }
    private func layoutWebSurface(reason: String, force: Bool = false) {
        guard isViewLoaded, let webView else { return }
        let signature = "\(view.window?.bounds ?? .zero)|\(view.bounds)|\(webView.bounds)|\(view.safeAreaInsets)"
        guard force || signature != lastLayoutSignature else { return }
        lastLayoutSignature = signature
        let expectedView = webView
        // Let the owning window finish its current layout before asking
        // WebKit's scroll surface to reconcile a display/scene size change.
        // No frame tricks, reload, viewport replacement or DOM rebuilding.
        DispatchQueue.main.async { [weak self, weak expectedView] in
            guard let self, let expectedView, expectedView === self.webView else { return }
            expectedView.setNeedsLayout()
            expectedView.scrollView.setNeedsLayout()
            expectedView.layoutIfNeeded()
            expectedView.scrollView.layoutIfNeeded()
            #if DEBUG
            self.recordFixtureGeometry(reason: reason, expectedView: expectedView)
            #endif
        }
    }
    #if DEBUG
    private func recordFixtureGeometry(reason: String, expectedView: WKWebView) {
        guard location.isFixture, expectedView === webView else { return }
        geometryRequestSequence += 1
        let sequence = geometryRequestSequence
        func rect(_ value: CGRect) -> [String: Double] { ["x": Double(value.minX), "y": Double(value.minY), "width": Double(value.width), "height": Double(value.height)] }
        func insets(_ value: UIEdgeInsets) -> [String: Double] { ["top": Double(value.top), "left": Double(value.left), "bottom": Double(value.bottom), "right": Double(value.right)] }
        var measured: [String: Any] = ["reason": reason, "checkpoint": geometryCheckpoint, "window": rect(view.window?.bounds ?? .zero), "view": rect(view.bounds), "webFrame": rect(expectedView.frame), "webBounds": rect(expectedView.bounds), "scrollBounds": rect(expectedView.scrollView.bounds), "safeArea": insets(view.safeAreaInsets), "contentInset": insets(expectedView.scrollView.contentInset), "adjustedContentInset": insets(expectedView.scrollView.adjustedContentInset), "minimumViewportInset": insets(expectedView.minimumViewportInset), "maximumViewportInset": insets(expectedView.maximumViewportInset)]
        if #available(iOS 26.0, *) { measured["obscuredContentInsets"] = insets(expectedView.obscuredContentInsets) }
        let script = """
        ({innerWidth,innerHeight,visualWidth:visualViewport?.width??null,visualHeight:visualViewport?.height??null,documentWidth:document.documentElement.clientWidth,documentHeight:document.documentElement.clientHeight,fixtureLayout:(()=>{try{return JSON.parse(document.querySelector('input[aria-label="App layout probe"]')?.value||'null')}catch{return null}})()})
        """
        expectedView.evaluateJavaScript(script) { [weak self, weak expectedView] value, _ in
            guard let self, expectedView === self.webView, sequence == self.geometryRequestSequence else { return }
            measured["javascript"] = value as? [String: Any] ?? [:]
            guard let bytes = try? JSONSerialization.data(withJSONObject: measured, options: [.sortedKeys]), let text = String(data: bytes, encoding: .utf8) else { return }
            self.controls.accessibilityValue = text
            print("BASABASA_NATIVE_GEOMETRY:" + text)
        }
    }
    #endif
    private func replaceStagingStore() {
        guard staging else { return }
        readinessTask?.cancel(); readinessPollTask?.cancel(); readinessEvaluationID = nil
        _ = startup.begin(now: ProcessInfo.processInfo.systemUptime); currentNavigation = nil
        selectedFileHash = nil; queuedFixtureURL = nil; fixtureNetworkReady = false
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "systemTechoTransfer", contentWorld: .page)
        journalSpeech.detach()
        webView.stopLoading(); webView.removeFromSuperview(); storeID = UUID(); makeWebView()
        if location.isFixture { installFixtureNetworkBoundary() }
        view.bringSubviewToFront(statusPanel); view.bringSubviewToFront(controls)
    }
    private func makeWebView() {
        let configuration = WKWebViewConfiguration()
        journalSpeech.install(on: configuration)
        configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: storeID)
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "systemTechoTransfer")
        if location.isFixture {
            let origin = location.base.absoluteString
            let script = """
            (()=>{const base=new URL(\(String(reflecting: origin)));const allowed=value=>{try{return new URL(value,location.href).origin===base.origin}catch{return false}};
            const fetchOriginal=window.fetch;window.fetch=function(input,...args){const value=typeof input==='string'?input:input.url;if(!allowed(value))return Promise.reject(new Error('Fixture external network blocked'));return fetchOriginal.call(this,input,...args)};
            const open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url,...args){if(!allowed(url))throw new Error('Fixture external network blocked');return open.call(this,method,url,...args)};
            navigator.sendBeacon=()=>false;window.WebSocket=class{constructor(){throw new Error('Fixture external network blocked')}};window.EventSource=class{constructor(){throw new Error('Fixture external network blocked')}};})();
            """
            configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: false))
            let probe = """
            (()=>{if(window.top!==window)return;const field=document.createElement('input');field.readOnly=true;field.setAttribute('aria-label','SW probe');field.value='SW checking';document.body.append(field);if(!('serviceWorker' in navigator)){field.value='SW unavailable';return}navigator.serviceWorker.register(new URL('native/ios/tests/fixture-sw.js',\(String(reflecting: origin))).href).then(reg=>{if(reg.active){field.value='SW registered';return}const worker=reg.installing||reg.waiting;if(!worker){field.value='SW registration without worker';return}const check=()=>{if(worker.state==='activated')field.value='SW registered';else if(worker.state==='redundant')field.value='SW redundant'};worker.addEventListener('statechange',check);check()}).catch(error=>{field.value='SW failed: '+error.name})})();
            """
            configuration.userContentController.addUserScript(WKUserScript(source: probe, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
            let downloadProbe = """
            (()=>{if(window.top!==window||location.pathname.endsWith('native-transfer.html'))return;const button=document.createElement('button');button.textContent='PNGを書き出す';button.onclick=()=>{const raw=atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5ioAAAAASUVORK5CYII=');const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));const a=document.createElement('a');a.href=url;a.download='native-fixture.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)};document.body.append(button)})();
            """
            configuration.userContentController.addUserScript(WKUserScript(source: downloadProbe, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        webView = WKWebView(frame: .zero, configuration: configuration)
        lastLayoutSignature = nil
        webView.accessibilityIdentifier = "native-webview-" + UUID().uuidString
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.isUserInteractionEnabled = false
        journalSpeech.attach(webView)
        webView.navigationDelegate = self; webView.uiDelegate = self
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.isOpaque = false; webView.backgroundColor = view.backgroundColor
        view.addSubview(webView)
        NSLayoutConstraint.activate([webView.leadingAnchor.constraint(equalTo: view.leadingAnchor), webView.trailingAnchor.constraint(equalTo: view.trailingAnchor), webView.topAnchor.constraint(equalTo: view.topAnchor), webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)])
    }
    private func installFixtureNetworkBoundary() {
        let rules = """
        [{"trigger":{"url-filter":"^https?://","unless-domain":["127.0.0.1"]},"action":{"type":"block"}}]
        """
        let expectedView = webView
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "BasabasaFixtureExternalBoundary", encodedContentRuleList: rules) { [weak self] list, _ in
            guard let self, expectedView === self.webView else { return }
            guard let list else { self.failedNavigation(); return }
            self.webView.configuration.userContentController.add(list)
            self.fixtureNetworkReady = true
            if let url = self.queuedFixtureURL { self.queuedFixtureURL = nil; self.load(url) }
        }
    }
    private func makeStatus() {
        statusPanel.axis = .vertical; statusPanel.spacing = 16; statusPanel.alignment = .center
        statusPanel.translatesAutoresizingMaskIntoConstraints = false
        statusPanel.backgroundColor = .secondarySystemBackground; statusPanel.layer.cornerRadius = 16
        statusPanel.isLayoutMarginsRelativeArrangement = true; statusPanel.layoutMargins = UIEdgeInsets(top: 20, left: 20, bottom: 20, right: 20)
        statusText.accessibilityIdentifier = "native-status"; statusText.numberOfLines = 0; statusText.textAlignment = .center; statusText.text = "手帳を準備しています…"
        retryButton.accessibilityIdentifier = "native-retry"; retryButton.setTitle("読み込みをやり直す", for: .normal); retryButton.addTarget(self, action: #selector(retryInitialLoad), for: .touchUpInside); retryButton.isHidden = true
        statusPanel.addArrangedSubview(statusText); statusPanel.addArrangedSubview(retryButton)
        view.addSubview(statusPanel)
        NSLayoutConstraint.activate([statusPanel.centerXAnchor.constraint(equalTo: view.centerXAnchor), statusPanel.centerYAnchor.constraint(equalTo: view.centerYAnchor), statusPanel.widthAnchor.constraint(lessThanOrEqualToConstant: 360), statusPanel.leadingAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 18), statusPanel.trailingAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -18)])
    }
    private func makeControls() {
        controls.translatesAutoresizingMaskIntoConstraints = false
        controls.setImage(UIImage(systemName: "ellipsis.circle.fill"), for: .normal)
        controls.tintColor = .label; controls.backgroundColor = .secondarySystemBackground
        controls.layer.cornerRadius = 19; controls.accessibilityLabel = "アプリの操作"; controls.accessibilityIdentifier = "native-menu"
        controls.showsMenuAsPrimaryAction = true
        view.addSubview(controls)
        NSLayoutConstraint.activate([controls.widthAnchor.constraint(equalToConstant: 38), controls.heightAnchor.constraint(equalToConstant: 38), controls.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -8), controls.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor, constant: -8)])
        updateMenu()
    }
    private func updateMenu() {
        let fullScreen = UIAction(title: screenHidden ? "時計を表示する" : "全画面表示にする", image: UIImage(systemName: "arrow.up.left.and.arrow.down.right")) { [weak self] _ in
            guard let self else { return }; self.screenHidden.toggle(); self.setNeedsStatusBarAppearanceUpdate(); self.setNeedsUpdateOfHomeIndicatorAutoHidden(); self.updateMenu()
        }
        var items: [UIMenuElement] = [fullScreen]
        if staging {
            items.append(UIAction(title: "引き継ぎについて", image: UIImage(systemName: "doc.badge.arrow.up")) { [weak self] _ in self?.showFirstUse() })
            items.append(UIAction(title: "新しい引き継ぎ領域でやり直す", image: UIImage(systemName: "arrow.clockwise")) { [weak self] _ in self?.confirmFreshStaging() })
        }
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "確認できません"
        items.append(UIAction(title: "アプリ " + version + "（試作）", attributes: .disabled) { _ in })
        #if DEBUG
        if location.isFixture {
            items.append(UIAction(title: "診断区切りを記録（検証）") { [weak self] _ in
                guard let self, let webView = self.webView else { return }
                self.geometryCheckpoint += 1
                self.recordFixtureGeometry(reason: "manual-observation", expectedView: webView)
            })
        }
        #endif
        controls.menu = UIMenu(children: items)
        updateControlsVisibility()
    }
    private func updateControlsVisibility() {
        controls.isHidden = !location.isFixture && !staging && initialNavigationComplete
    }
    private func showFirstUse() {
        guard nativeFirstUse == nil else { return }
        statusPanel.isHidden = true
        let panel = UIStackView(); panel.axis = .vertical; panel.spacing = 18; panel.translatesAutoresizingMaskIntoConstraints = false
        panel.isLayoutMarginsRelativeArrangement = true; panel.layoutMargins = UIEdgeInsets(top: 22, left: 22, bottom: 22, right: 22)
        panel.backgroundColor = .systemBackground; panel.layer.cornerRadius = 18
        let title = UILabel(); title.text = "バサバサ手帳を引き継ぐ"; title.font = .preferredFont(forTextStyle: .title2); title.numberOfLines = 0
        let text = UILabel(); text.numberOfLines = 0; text.text = "ホーム画面のWeb版とこのアプリは、端末内の保存場所が別です。Web版を削除せず、引き継ぎファイルから記録・未送信データ・添付を読み込んでください。確認が終わるまで元のデータは残ります。"
        let importing = UIButton(type: .system); importing.accessibilityIdentifier = "native-open-transfer"; importing.setTitle("引き継ぎ画面を開く", for: .normal); importing.addTarget(self, action: #selector(openTransfer), for: .touchUpInside)
        let skip = UIButton(type: .system); skip.accessibilityIdentifier = "native-skip"; skip.setTitle("引き継がずに始める", for: .normal); skip.addTarget(self, action: #selector(confirmSkip), for: .touchUpInside)
        [title, text, importing, skip].forEach { panel.addArrangedSubview($0) }
        let scroll = UIScrollView(); scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll); scroll.addSubview(panel); nativeFirstUse = scroll
        NSLayoutConstraint.activate([scroll.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor), scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), scroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor), panel.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 24), panel.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24), panel.centerXAnchor.constraint(equalTo: scroll.frameLayoutGuide.centerXAnchor), panel.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -36)])
        view.bringSubviewToFront(controls)
    }
    private func confirmFreshStaging() {
        let alert = UIAlertController(title: "新しい領域でやり直しますか？", message: "現在の未採用領域や元のWeb版は削除せず、別の空の保存領域で引き継ぎをやり直します。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "キャンセル", style: .cancel))
        alert.addAction(UIAlertAction(title: "やり直す", style: .default) { [weak self] _ in
            guard let self else { return }; self.replaceStagingStore(); self.nativeFirstUse?.removeFromSuperview(); self.nativeFirstUse = nil; self.showFirstUse()
        }); present(alert, animated: true)
    }
    @objc private func openTransfer() { nativeFirstUse?.removeFromSuperview(); nativeFirstUse = nil; load(location.transfer) }
    @objc private func confirmSkip() {
        let alert = UIAlertController(title: "引き継がずに始めますか？", message: "Web版の端末内データはこのアプリへ入りません。元のWeb版のデータは削除しません。", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "戻る", style: .cancel))
        alert.addAction(UIAlertAction(title: "引き継がずに始める", style: .default) { [weak self] _ in
            guard let self else { return }; self.replaceStagingStore()
            do { try self.activateStore(); self.nativeFirstUse?.removeFromSuperview(); self.nativeFirstUse = nil; self.load(self.location.base) }
            catch { self.statusText.text = "保存先の履歴を保持できないため、切り替えを停止しました。元の記録は削除していません。"; self.statusPanel.isHidden = false }
        }); present(alert, animated: true)
    }
    private func activateStore() throws {
        let defaults = UserDefaults.standard
        let historyKey = activeStoreKey + ".previousActiveStoreIDs"
        let history = try StoreHistory.retaining(previous: defaults.string(forKey: activeStoreKey), history: defaults.object(forKey: historyKey), adopting: storeID)
        // Save the previous reference first. A crash between these writes keeps
        // the previous store active, with an extra safe history reference.
        defaults.set(history, forKey: historyKey)
        defaults.set(storeID.uuidString, forKey: activeStoreKey)
        staging = false; selectedFileHash = nil; updateMenu()
    }
    private func beginReadiness() {
        readinessTask?.cancel(); readinessPollTask?.cancel(); readinessEvaluationID = nil
        let token = startup.begin(now: ProcessInfo.processInfo.systemUptime)
        webView.isUserInteractionEnabled = false
        statusText.text = "手帳を準備しています…"; retryButton.isHidden = true; statusPanel.isHidden = false
        view.bringSubviewToFront(statusPanel); view.bringSubviewToFront(controls)
        updateControlsVisibility()
        let expectedView = webView
        let task = DispatchWorkItem { [weak self, weak expectedView] in
            guard let self, expectedView === self.webView,
                  self.startup.isSlow(token, now: ProcessInfo.processInfo.systemUptime) else { return }
            self.statusText.text = "準備に時間がかかっています。完了すると自動で開きます。通信を確認して、そのまま待つか、読み込みをやり直してください。保存済みの記録は変更していません。"
            self.retryButton.isHidden = false; self.statusPanel.isHidden = false
            // Keep observing this document after the notice; do not reload it.
            self.checkAppReadiness(token: token)
        }
        readinessTask = task; DispatchQueue.main.asyncAfter(deadline: .now() + 12, execute: task)
    }
    private func load(_ url: URL) {
        if location.isFixture && !fixtureNetworkReady { queuedFixtureURL = url; return }
        beginReadiness()
        if let currentNavigation { supersededNavigations.add(currentNavigation) }
        currentNavigation = webView.load(URLRequest(url: url))
    }
    @objc private func retryInitialLoad() {
        // This native control is outside the disabled Web surface. Once a
        // document is ready, retry can never replace its editable DOM.
        guard !initialNavigationComplete else { return }
        load(staging ? location.transfer : location.base)
    }
    func resumeFromShortcut() {
        guard isViewLoaded else { return }
        layoutWebSurface(reason: "scene-active", force: true)
        if !initialNavigationComplete {
            checkAppReadiness(token: startup.epoch)
            return
        }
        webView.evaluateJavaScript("window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'))", completionHandler: nil)
    }
    private func failedNavigation() {
        guard !initialNavigationComplete else { return }
        statusText.text = "画面を読み込めませんでした。通信を確認してください。保存済みの記録や元のWeb版は変更していません。"
        retryButton.isHidden = false; statusPanel.isHidden = false
        view.bringSubviewToFront(statusPanel); view.bringSubviewToFront(controls)
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard webView === self.webView, let navigation, !supersededNavigations.contains(navigation) else { return }
        if currentNavigation !== navigation {
            if let currentNavigation { supersededNavigations.add(currentNavigation) }
            beginReadiness(); currentNavigation = navigation
        }
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === self.webView, let navigation, currentNavigation === navigation else { return }
        startup.commit(startup.epoch)
        checkAppReadiness(token: startup.epoch)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView, let navigation, currentNavigation === navigation else { return }
        guard let url = webView.url, location.isApp(url) else { failedNavigation(); return }
        checkAppReadiness(token: startup.epoch)
    }
    private func finishReadiness() {
        guard startup.markReady(startup.epoch) else { return }
        readinessTask?.cancel(); readinessPollTask?.cancel(); readinessEvaluationID = nil
        webView.isUserInteractionEnabled = true; statusPanel.isHidden = true
        updateControlsVisibility(); layoutWebSurface(reason: "document-ready", force: true)
    }
    private func checkAppReadiness(token: UUID) {
        guard startup.shouldPoll(token), UIApplication.shared.applicationState == .active, let url = webView.url, location.isApp(url) else { return }
        if staging && location.isTransfer(url) { return } // Only the transfer module's explicit ready handshake unlocks staging.
        readinessPollTask?.cancel()
        let evaluation = UUID(); readinessEvaluationID = evaluation
        let expression = location.isFixture ? "window.__sthNativeFixtureReady===true" : """
        (() => {
            const ready = target => {
                try { return typeof target?.__sthStartup?.isReady === 'function' && target.__sthStartup.isReady() === true; }
                catch { return false; }
            };
            return !!window.__sthWorkspace && ready(window) &&
                Array.from(document.querySelectorAll('iframe')).some(frame => {
                    try { const pane = frame.contentWindow; return !!pane.__sthWorkspacePane && ready(pane); }
                    catch { return false; }
                });
        })()
        """
        let expectedView = webView!
        expectedView.evaluateJavaScript(expression) { [weak self, weak expectedView] result, _ in
            guard let self, expectedView === self.webView, self.startup.shouldPoll(token), self.readinessEvaluationID == evaluation else { return }
            self.readinessEvaluationID = nil
            if result as? Bool == true { self.finishReadiness() }
            else {
                let task = DispatchWorkItem { [weak self, weak expectedView] in
                    guard let self, expectedView === self.webView else { return }
                    self.checkAppReadiness(token: token)
                }
                self.readinessPollTask = task
                let elapsed = ProcessInfo.processInfo.systemUptime - self.startup.startedAt
                DispatchQueue.main.asyncAfter(deadline: .now() + StartupReadiness.pollDelay(elapsed: elapsed), execute: task)
            }
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard webView === self.webView else { decisionHandler(.cancel); return }
        if navigationResponse.isForMainFrame, let response = navigationResponse.response as? HTTPURLResponse, !(200...299).contains(response.statusCode) {
            // Navigation responses carry no WKNavigation identity. Never let an
            // obsolete response change the current document's readiness UI.
            // The matching didFail callback (or soft waiting timer) handles it.
            decisionHandler(.cancel); return
        }
        if !navigationResponse.canShowMIMEType {
            guard !staging, let url = navigationResponse.response.url, location.isDownload(url), !downloads.isBusy else { decisionHandler(.cancel); return }
            decisionHandler(.download); return
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { guard webView === self.webView, !staging else { download.cancel(nil); return }; downloads.begin(download) }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { guard webView === self.webView, !staging else { download.cancel(nil); return }; downloads.begin(download) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { if webView === self.webView, currentNavigation === navigation { failedNavigation() } }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { if webView === self.webView, currentNavigation === navigation { failedNavigation() } }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.webView else { return }
        journalSpeech.stop(reason: "web_process_stopped")
        readinessTask?.cancel(); readinessPollTask?.cancel(); readinessEvaluationID = nil
        _ = startup.begin(now: ProcessInfo.processInfo.systemUptime)
        webView.isUserInteractionEnabled = false
        // Do not silently reload a document that may contain a draft.
        statusText.text = "表示処理が停止しました。端末に保存済みの記録は削除していません。編集中の内容を確認できないため、自動で再読み込みしていません。"
        retryButton.isHidden = true; statusPanel.isHidden = false
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView === self.webView else { decisionHandler(.cancel); return }
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if staging {
            decisionHandler(location.isTransfer(url) ? .allow : .cancel); return
        }
        if navigationAction.shouldPerformDownload, location.isDownload(url),
           let source = navigationAction.sourceFrame.request.url, location.isApp(source), !downloads.isBusy {
            decisionHandler(.download); return
        }
        if location.isApp(url) { decisionHandler(.allow); return }
        if location.isFixture { decisionHandler(.cancel); return }
        decisionHandler(.cancel)
        if location.isAllowedShortcut(url) {
            let origin = navigationAction.sourceFrame.securityOrigin
            guard let sourceURL = navigationAction.sourceFrame.request.url, location.isApp(sourceURL),
                  let currentURL = webView.url, location.isApp(currentURL),
                  location.matchesOrigin(scheme: origin.protocol, host: origin.host, port: origin.port) else { return }
            UIApplication.shared.open(url)
        } else if location.isExternalWebDestination(url), navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url)
        }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard webView === self.webView else { return nil }
        guard let url = navigationAction.request.url else { return nil }
        // WebKit only admits user-gesture window.open calls because automatic
        // JavaScript windows are disabled above. Even same-app information
        // pages must never replace the original document and its live draft.
        let origin = navigationAction.sourceFrame.securityOrigin
        if !staging, !location.isFixture, location.isBrowserDestination(url),
           let sourceURL = navigationAction.sourceFrame.request.url, location.isApp(sourceURL),
           let currentURL = webView.url, location.isApp(currentURL),
           location.matchesOrigin(scheme: origin.protocol, host: origin.host, port: origin.port) {
            UIApplication.shared.open(url)
        }
        return nil
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        let expectedPort = location.base.port ?? (location.base.scheme == "https" ? 443 : 80)
        guard message.webView === self.webView, staging, message.frameInfo.isMainFrame, let url = webView.url, location.isTransfer(url),
              let frameURL = message.frameInfo.request.url, location.isTransfer(frameURL),
              origin.protocol == location.base.scheme, origin.host == location.base.host,
              (origin.port == 0 ? (origin.protocol == "https" ? 443 : 80) : origin.port) == expectedPort,
              let body = message.body as? [String: Any], let action = body["action"] as? String else {
            replyHandler(nil, "この画面では引き継ぎを実行できません。"); return
        }
        switch action {
        case "ready": finishReadiness(); replyHandler(["ready": true], nil)
        case "pickImportFile":
            guard pickerReply == nil, presentedViewController == nil else { replyHandler(nil, "ファイルを選択中です。"); return }
            selectedFileHash = nil
            #if DEBUG
            if location.isFixture && ProcessInfo.processInfo.environment["BASABASA_TEST_IMPORT_FIXTURE"] == "1" {
                let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("native-transfer-fixture.json")
                readImportFile(url, reply: replyHandler); return
            }
            #endif
            pickerSourceView = webView; pickerReply = replyHandler
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.json], asCopy: true); picker.allowsMultipleSelection = false; picker.delegate = self; present(picker, animated: true)
        case "activate":
            guard let receipt = body["receipt"] as? [String: Any], let selectedFileHash,
                  TransferReceipt.isValid(receipt, selectedFileHash: selectedFileHash) else {
                replyHandler(nil, "引き継ぎの検証結果を確認できません。元の記録は残しています。"); return
            }
            do { try activateStore() }
            catch { replyHandler(nil, "以前の保存先を保持できないため、切り替えを停止しました。元の記録は残しています。"); return }
            replyHandler(["activated": true], nil)
            DispatchQueue.main.async { [weak self] in guard let self else { return }; self.load(self.location.base) }
        default: replyHandler(nil, "この操作には対応していません。")
        }
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { selectedFileHash = nil; pickerReply?(["cancelled": true], nil); pickerReply = nil }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let reply = pickerReply else { return }; pickerReply = nil
        guard pickerSourceView === webView else { selectedFileHash = nil; reply(nil, "取り込み画面が変わったため、選択を採用していません。"); return }
        pickerSourceView = nil
        guard urls.count == 1, let url = urls.first else { reply(nil, "ファイルを1つ選んでください。"); return }
        readImportFile(url, reply: reply)
    }
    private func readImportFile(_ url: URL, reply: (Any?, String?) -> Void) {
        let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }
        do {
            let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Self.maximumFileBytes + 1
            guard size > 0, size <= Self.maximumFileBytes else { reply(nil, "引き継ぎファイルは64MB以内のJSONを選んでください。"); return }
            let data = try Data(contentsOf: url, options: [.mappedIfSafe])
            guard data.count <= Self.maximumFileBytes, let text = String(data: data, encoding: .utf8), Data(text.utf8) == data else { reply(nil, "UTF-8の引き継ぎJSONを選んでください。"); return }
            selectedFileHash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            reply(["text": text], nil)
        } catch { reply(nil, "ファイルを読み込めませんでした。元のデータは変更していません。") }
    }
}
