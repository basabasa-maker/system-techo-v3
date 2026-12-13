import Foundation
import CoreFoundation

enum TransferReceipt {
    static func isValid(_ value: [String: Any], selectedFileHash: String) -> Bool {
        guard value["format"] as? String == "system-techo-native-import-receipt",
              let version = value["version"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 1,
              let verified = value["verified"] as? NSNumber,
              CFGetTypeID(verified) == CFBooleanGetTypeID(), verified.boolValue,
              let transferID = value["transferId"] as? String,
              transferID.range(of: "^[A-Za-z0-9_-]{8,100}$", options: .regularExpression) != nil,
              let sha256 = value["sha256"] as? String,
              sha256.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              let raw = value["rawFileSha256"] as? String,
              raw.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              selectedFileHash.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              raw == selectedFileHash else { return false }
        return true
    }
}
