import Foundation

/// A timeout is an informational waiting state, never proof of document readiness.
/// A new navigation invalidates all old timers and asynchronous JS results.
struct StartupReadiness {
    private(set) var epoch = UUID()
    private(set) var startedAt: TimeInterval = 0
    private(set) var isReady = false
    private var committed = false
    mutating func begin(now: TimeInterval) -> UUID {
        epoch = UUID(); startedAt = now; isReady = false; committed = false
        return epoch
    }
    func isCurrent(_ token: UUID) -> Bool { token == epoch }
    mutating func commit(_ token: UUID) { if isCurrent(token) { committed = true } }
    func shouldPoll(_ token: UUID) -> Bool { isCurrent(token) && committed && !isReady }
    func isSlow(_ token: UUID, now: TimeInterval) -> Bool { isCurrent(token) && !isReady && now - startedAt >= 12 }
    @discardableResult mutating func markReady(_ token: UUID) -> Bool {
        guard shouldPoll(token) else { return false }
        isReady = true; return true
    }
    static func pollDelay(elapsed: TimeInterval) -> TimeInterval {
        elapsed < 2 ? 0.1 : elapsed < 12 ? 0.5 : 1
    }
}
