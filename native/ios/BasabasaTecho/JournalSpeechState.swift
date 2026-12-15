import Foundation

/// Text only. No storage and no audio. Volatile results replace the previous
/// hypothesis; finalized analyzer ranges append once to the session transcript.
struct JournalSpeechState {
    enum Failure: Error { case busy }
    private(set) var requestID: String?
    private var committed = ""
    private var volatile = ""
    var canBegin: Bool { requestID == nil }
    var text: String { committed + volatile }
    mutating func begin(_ id: String) throws {
        guard canBegin else { throw Failure.busy }
        requestID = id; committed = ""; volatile = ""
    }
    mutating func receive(_ text: String, final: Bool) {
        guard requestID != nil else { return }
        if final { committed += text; volatile = "" } else { volatile = text }
    }
    @discardableResult mutating func finish() -> String {
        let result = text; requestID = nil
        return result
    }
}

/// Pure notification policy, shared by the live observer and synthetic checks.
enum JournalSpeechAudioEvent {
    case background
    case routeChange(categoryOnly: Bool)
    case interruption(began: Bool)
    static func stopReason(for event: Self) -> String? {
        switch event {
        case .background: return "background"
        case .routeChange(categoryOnly: true), .interruption(began: false): return nil
        case .routeChange(categoryOnly: false), .interruption(began: true): return "audio_interrupted"
        }
    }
}
