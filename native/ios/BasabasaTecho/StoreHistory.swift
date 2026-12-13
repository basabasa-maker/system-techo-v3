import Foundation

enum StoreHistory {
    enum Failure: Error { case invalidHistory, full }
    static func retaining(previous: String?, history: Any?, adopting: UUID) throws -> [String] {
        let rows: [String]
        if history == nil { rows = [] }
        else if let existing = history as? [String], existing.count <= 128,
                existing.allSatisfy({UUID(uuidString: $0) != nil}) { rows = existing }
        else { throw Failure.invalidHistory }
        guard let previous else { return rows }
        guard let previousUUID = UUID(uuidString: previous) else { throw Failure.invalidHistory }
        if previousUUID == adopting || rows.contains(where: {UUID(uuidString: $0) == previousUUID}) { return rows }
        guard rows.count < 128 else { throw Failure.full }
        return rows + [previous]
    }
}
