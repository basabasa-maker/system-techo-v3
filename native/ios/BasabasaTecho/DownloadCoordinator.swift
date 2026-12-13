import UIKit
import WebKit

final class DownloadCoordinator: NSObject, WKDownloadDelegate {
    private final class State {
        let download: WKDownload
        var directory: URL?
        var destination: URL?
        var observation: NSKeyValueObservation?
        var sizeTimer: Timer?
        init(_ download: WKDownload) { self.download = download }
    }
    private let location: AppLocation
    private let share: (URL, @escaping () -> Void) -> Bool
    private let failure: () -> Void
    private var states: [ObjectIdentifier: State] = [:]
    var isBusy: Bool { !states.isEmpty }
    init(location: AppLocation, share: @escaping (URL, @escaping () -> Void) -> Bool, failure: @escaping () -> Void) {
        self.location = location; self.share = share; self.failure = failure
    }
    func begin(_ download: WKDownload) {
        guard !isBusy, let url = download.originalRequest?.url, location.isDownload(url) else { download.cancel(nil); return }
        let state = State(download); states[ObjectIdentifier(download)] = state; download.delegate = self
        state.observation = download.progress.observe(\.completedUnitCount, options: [.new]) { [weak self, weak download] progress, _ in
            guard progress.completedUnitCount > DownloadPolicy.maximumBytes, let download else { return }
            DispatchQueue.main.async { self?.reject(download) }
        }
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let state = states[ObjectIdentifier(download)], let url = response.url, location.isDownload(url),
              DownloadPolicy.acceptsLength(response.expectedContentLength) else { completionHandler(nil); reject(download); return }
        let name = DownloadPolicy.safeFilename(suggestedFilename)
        do {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("native-download-" + UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.protectionKey: FileProtectionType.complete])
            state.directory = directory; state.destination = directory.appendingPathComponent(name)
            state.sizeTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self, weak download] _ in
                guard let self, let download, let destination = self.states[ObjectIdentifier(download)]?.destination,
                      let size = try? destination.resourceValues(forKeys: [.fileSizeKey]).fileSize,
                      Int64(size) > DownloadPolicy.maximumBytes else { return }
                self.reject(download)
            }
            completionHandler(state.destination)
        } catch { completionHandler(nil); reject(download) }
    }
    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        guard let url = request.url, location.isApp(url) else { decisionHandler(.cancel); reject(download); return }
        decisionHandler(.allow)
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let state = states[ObjectIdentifier(download)], let destination = state.destination,
              let size = try? destination.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              Int64(size) <= DownloadPolicy.maximumBytes else { reject(download); return }
        state.sizeTimer?.invalidate(); state.observation?.invalidate()
        try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        if !share(destination, { [weak self, weak download] in guard let download else { return }; self?.cleanup(download) }) { reject(download) }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) { reject(download) }
    private func reject(_ download: WKDownload) {
        guard states[ObjectIdentifier(download)] != nil else { return }
        cleanup(download); download.cancel(nil); failure()
    }
    private func cleanup(_ download: WKDownload) {
        guard let state = states.removeValue(forKey: ObjectIdentifier(download)) else { return }
        state.observation?.invalidate(); state.sizeTimer?.invalidate()
        // The only removed path is the new UUID directory created above.
        if let directory = state.directory { try? FileManager.default.removeItem(at: directory) }
    }
}
