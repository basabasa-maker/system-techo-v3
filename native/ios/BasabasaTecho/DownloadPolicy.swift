import Foundation

enum DownloadPolicy {
    static let maximumBytes: Int64 = 64 * 1024 * 1024
    static func acceptsLength(_ length: Int64) -> Bool { length >= 0 && length <= maximumBytes }
    static func safeFilename(_ suggested: String) -> String {
        let basename = suggested.replacingOccurrences(of: "\\", with: "/").split(separator: "/").last.map(String.init) ?? ""
        let filtered = String(String.UnicodeScalarView(basename.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }))
        guard !["", ".", ".."].contains(filtered) else { return "手帳のファイル" }
        let candidateExtension = (filtered as NSString).pathExtension
        let preserveExtension = !candidateExtension.isEmpty && candidateExtension.count <= 16 && candidateExtension.unicodeScalars.allSatisfy { CharacterSet.alphanumerics.contains($0) }
        let suffix = preserveExtension ? "." + candidateExtension : ""
        let stem = preserveExtension ? (filtered as NSString).deletingPathExtension : filtered
        var result = ""
        for character in stem {
            if (result + String(character)).utf8.count > 180 - suffix.utf8.count { break }
            result.append(character)
        }
        return (result.isEmpty ? "手帳のファイル" : result) + suffix
    }
}
