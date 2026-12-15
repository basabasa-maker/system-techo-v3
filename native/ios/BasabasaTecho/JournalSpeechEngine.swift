import UIKit
import Speech
import AVFoundation

/// SpeechTranscriber is exclusively on-device. No SFSpeechRecognizer fallback,
/// network audio client, audio file or persistent transcript is used. Model
/// download is limited to the explicit prepareModel operation.
@available(iOS 26.0, *)
@MainActor final class JournalSpeechEngine {
    typealias Event = ([String: Any]) -> Void
    private var state = JournalSpeechState()
    private var generation = UUID()
    private var engine: AVAudioEngine?
    private var tapInstalled = false
    private var audioSessionActive = false
    private var analyzer: SpeechAnalyzer?
    private var input: AsyncStream<AnalyzerInput>.Continuation?
    private var resultsTask: Task<Void, Never>?
    private var stopping = false
    private var finishReason = "stopped"
    private var timeout: Task<Void, Never>?
    private var emit: Event?
    private var observers: [NSObjectProtocol] = []

    init() {
        for name in [UIApplication.didEnterBackgroundNotification, AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
                // queue: .main permits synchronous classification and generation
                // capture. A deferred notification must not stop a newer session.
                MainActor.assumeIsolated {
                    guard let self, let event = Self.audioEvent(notification),
                          let reason = JournalSpeechAudioEvent.stopReason(for: event), !self.state.canBegin else { return }
                    let session = self.generation
                    Task { @MainActor [weak self] in
                        guard let self, self.generation == session else { return }
                        self.stop(reason: reason)
                    }
                }
            })
        }
    }
    deinit { observers.forEach(NotificationCenter.default.removeObserver) }
    private static func audioEvent(_ notification: Notification) -> JournalSpeechAudioEvent? {
        switch notification.name {
        case UIApplication.didEnterBackgroundNotification: return .background
        case AVAudioSession.routeChangeNotification:
            guard let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return nil }
            // setCategory(.record) itself emits categoryChange. It is not a lost
            // input route and must not immediately cancel a newly started mic.
            return .routeChange(categoryOnly: reason == .categoryChange)
        case AVAudioSession.interruptionNotification:
            guard let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: raw) else { return nil }
            return .interruption(began: type == .began)
        default: return nil
        }
    }

    static func capabilities() async -> [String: Any] {
        let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "ja-JP"))
        let supported = SpeechTranscriber.isAvailable && locale != nil
        let installed = await SpeechTranscriber.installedLocales.contains { $0.identifier.replacingOccurrences(of: "_", with: "-").lowercased() == "ja-jp" }
        return ["available": supported && installed, "onDevice": true, "locale": "ja-JP", "engine": "SpeechAnalyzer", "modelInstalled": installed,
                "code": !supported ? "unsupported" : !installed ? "model_missing" : "ready"]
    }
    /// Explicit user-requested language-model setup, never called by start.
    static func prepareModel() async throws -> [String: Any] {
        guard SpeechTranscriber.isAvailable,
              let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "ja-JP")) else { throw Failure("unsupported") }
        let module = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [])
        do {
            try await AssetInventory.reserve(locale: locale)
            if let installation = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
                try await installation.downloadAndInstall()
            }
        } catch { throw Failure("model_install_failed") }
        let result = await capabilities()
        guard result["available"] as? Bool == true else { throw Failure("model_missing") }
        return result
    }
    func start(id: String, emit: @escaping Event) async throws {
        guard !Task.isCancelled else {
            emit(["type": "final", "requestId": id, "text": "", "reason": "stopped"]); return
        }
        try state.begin(id) // reserve before permissions/asset checks can suspend
        generation = UUID(); let session = generation; self.emit = emit; stopping = false; finishReason = "stopped"
        do {
            let capability = await Self.capabilities()
            guard generation == session, !stopping else { return }
            guard capability["available"] as? Bool == true else { throw Failure(capability["code"] as? String ?? "unsupported") }
            let speechAllowed = await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0 == .authorized) }
            }
            guard generation == session, !stopping else { return }
            guard speechAllowed else { throw Failure("speech_permission") }
            let micAllowed = await AVAudioApplication.requestRecordPermission()
            guard generation == session, !stopping else { return }
            guard micAllowed, UIApplication.shared.applicationState == .active else { throw Failure("microphone_permission_or_inactive") }
            let transcriber = SpeechTranscriber(locale: Locale(identifier: "ja-JP"), transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [])
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else { throw Failure("audio_format") }
            guard generation == session, !stopping else { return }
            self.analyzer = analyzer
            let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream(bufferingPolicy: .bufferingOldest(32))
            input = continuation
            resultsTask = Task { [weak self] in
                do {
                    for try await result in transcriber.results {
                        guard let self, self.generation == session else { return }
                        self.state.receive(String(result.text.characters), final: result.isFinal)
                        self.send("partial")
                    }
                    guard let self, self.generation == session else { return }
                    self.complete(reason: self.finishReason)
                } catch {
                    guard let self, self.generation == session else { return }
                    self.fail("recognition_failed")
                }
            }
            // Apple documents start as returning immediately; WWDC25 starts
            // its microphone afterward too. Do not turn this into an untracked
            // session-lifetime task based on an assumed input-draining await.
            try await analyzer.start(inputSequence: stream)
            guard generation == session, !stopping else { return }
            let audioSession = AVAudioSession.sharedInstance()
            try audioSession.setCategory(.record, mode: .measurement, options: [])
            try audioSession.setActive(true); audioSessionActive = true
            let engine = AVAudioEngine(); self.engine = engine
            let node = engine.inputNode
            let hardwareFormat = node.outputFormat(forBus: 0)
            let converter = try JournalSpeechAudioConverter(from: hardwareFormat, to: format)
            node.installTap(onBus: 0, bufferSize: 4096, format: hardwareFormat) { [weak self] buffer, _ in
                do {
                    let output = try converter.convert(buffer)
                    if output.frameLength > 0, case .dropped = continuation.yield(AnalyzerInput(buffer: output)) {
                        Task { @MainActor in guard let self, self.generation == session else { return }; self.fail("audio_overflow") }
                    }
                } catch {
                    Task { @MainActor in guard let self, self.generation == session else { return }; self.fail("audio_conversion") }
                }
            }
            tapInstalled = true
            engine.prepare(); try engine.start()
        } catch {
            guard generation == session, !state.canBegin else { return }
            fail((error as? Failure)?.code ?? "audio_start_failed")
            throw error
        }
    }
    func stop(reason: String = "stopped") {
        guard !state.canBegin, !stopping else { return }
        stopping = true; finishReason = reason; stopAudio(); input?.finish(); input = nil
        if reason == "background" || analyzer == nil { complete(reason: reason); return }
        let session = generation
        // Finalization may fail or stall; emit the retained partial in either case.
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled, let self, self.generation == session else { return }
            self.send("error", code: "finalization_timeout")
            self.complete(reason: reason)
        }
        Task { [weak self] in
            guard let self else { return }
            do {
                try await self.analyzer?.finalizeAndFinishThroughEndOfInput()
                await self.resultsTask?.value
            }
            catch { if self.generation == session { self.send("error", code: "finalization_failed") } }
            guard self.generation == session else { return }
            self.complete(reason: reason)
        }
    }
    private func stopAudio() {
        if let engine { engine.stop(); if tapInstalled { engine.inputNode.removeTap(onBus: 0) } }
        tapInstalled = false
        engine = nil
        if audioSessionActive { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
        audioSessionActive = false
    }
    private func fail(_ code: String) { send("error", code: code); complete(reason: "error") }
    private func send(_ type: String, code: String? = nil, reason: String? = nil) {
        guard let id = state.requestID else { return }
        var event: [String: Any] = ["type": type, "requestId": id, "text": state.text]
        if let code { event["code"] = code }; if let reason { event["reason"] = reason }
        emit?(event)
    }
    private func complete(reason: String) {
        guard !state.canBegin else { return }
        stopAudio(); send("final", reason: reason); state.finish(); generation = UUID()
        input?.finish(); input = nil; timeout?.cancel(); timeout = nil
        resultsTask?.cancel(); resultsTask = nil
        let old = analyzer; analyzer = nil
        Task { await old?.cancelAndFinishNow() }
        emit = nil; stopping = false
    }
    struct Failure: Error { let code: String; init(_ code: String) { self.code = code } }
}
