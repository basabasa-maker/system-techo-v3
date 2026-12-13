import Foundation
import CoreFoundation

struct AppLocation {
    static let production = URL(string: "https://basabasa-maker.github.io/system-techo-v3/")!
    let base: URL
    let isFixture: Bool
    var transfer: URL { base.appendingPathComponent("native-transfer.html") }

    init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        #if DEBUG
        if let value = environment["BASABASA_TEST_BASE_URL"],
           let url = URL(string: value), url.scheme == "http", url.host == "127.0.0.1",
           url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
           url.hasDirectoryPath {
            base = url; isFixture = true; return
        }
        #endif
        base = Self.production; isFixture = false
    }
    init(base: URL, fixture: Bool) { self.base = base; isFixture = fixture }
    func sameOrigin(_ url: URL) -> Bool {
        url.scheme == base.scheme && url.host == base.host && effectivePort(url) == effectivePort(base)
            && url.user == nil && url.password == nil
    }
    private func effectivePort(_ url: URL) -> Int { url.port ?? (url.scheme == "https" ? 443 : 80) }
    func isApp(_ url: URL) -> Bool {
        guard sameOrigin(url), !url.pathComponents.contains("..") else { return false }
        let prefix = base.path.hasSuffix("/") ? base.path : base.path + "/"
        return url.path == base.path || url.path.hasPrefix(prefix)
    }
    func isTransfer(_ url: URL) -> Bool {
        sameOrigin(url) && url.path == transfer.path && url.query == nil && url.fragment == nil
    }
    func matchesOrigin(scheme: String, host: String, port: Int) -> Bool {
        let normalizedPort = port == 0 ? (scheme == "https" ? 443 : 80) : port
        return scheme == base.scheme && host == base.host && normalizedPort == effectivePort(base)
    }
    func isExternalWebDestination(_ url: URL) -> Bool {
        isBrowserDestination(url) && !isApp(url)
    }
    func isBrowserDestination(_ url: URL) -> Bool {
        ["https", "http"].contains(url.scheme ?? "") && url.host != nil && url.user == nil && url.password == nil
    }
    func isDownload(_ url: URL) -> Bool {
        if isApp(url) { return true }
        guard url.scheme == "blob", let inner = URL(string: String(url.absoluteString.dropFirst(5))) else { return false }
        return sameOrigin(inner)
    }
    func isAllowedShortcut(_ url: URL) -> Bool {
        guard url.scheme == "shortcuts", url.host == "run-shortcut", url.path.isEmpty,
              url.user == nil, url.password == nil, url.fragment == nil,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let items = components.queryItems, items.count == 3,
              Set(items.map(\.name)) == Set(["name", "input", "text"]),
              let name = items.first(where: {$0.name == "name"})?.value,
              !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, name.count <= 100,
              items.first(where: {$0.name == "input"})?.value == "text",
              let text = items.first(where: {$0.name == "text"})?.value,
              text.utf8.count <= 8192,
              let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              Set(json.keys) == Set(["request_id", "date", "issued_at"]),
              let requestID = json["request_id"] as? String,
              requestID.range(of: "^[A-Za-z0-9_-]{20,100}$", options: .regularExpression) != nil,
              let date = json["date"] as? String,
              date.range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", options: .regularExpression) != nil,
              let issued = json["issued_at"] as? NSNumber, CFGetTypeID(issued) != CFBooleanGetTypeID(), issued.doubleValue.isFinite, issued.doubleValue > 0 else { return false }
        return true
    }
    static func isHealthReturn(_ url: URL) -> Bool {
        url.scheme == "basabasatecho" && url.host == "health-return"
            && url.path.isEmpty && url.user == nil && url.password == nil
            && url.query == nil && url.fragment == nil
    }
}
