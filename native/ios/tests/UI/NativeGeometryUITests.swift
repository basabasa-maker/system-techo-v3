import XCTest

// Read-only inspection of an already running synthetic fixture. Does not
// launch, activate, reload or terminate the app while measuring a stale layout.
final class NativeGeometryUITests: XCTestCase {
    func testReadCurrentWindowWebAndJavaScriptBounds() throws {
        guard ProcessInfo.processInfo.environment["BASABASA_TEST_ATTACH_RUNNING"] == "1",
              let raw = ProcessInfo.processInfo.environment["BASABASA_TEST_BASE_URL"],
              let url = URL(string: raw), url.scheme == "http", url.host == "127.0.0.1" else {
            throw XCTSkip("Explicit read-only attachment to an owned loopback fixture is required.")
        }
        let application = XCUIApplication()
        XCTAssertTrue(application.exists)
        let control = application.buttons["native-menu"]
        XCTAssertTrue(control.waitForExistence(timeout: 5))
        let bytes = try XCTUnwrap((control.value as? String)?.data(using: .utf8))
        let value = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        XCTAssertNotNil(value["window"])
        XCTAssertNotNil(value["webBounds"])
        XCTAssertNotNil(value["javascript"])
        let evidence = XCTAttachment(data: bytes, uniformTypeIdentifier: "public.json")
        evidence.name = "native-window-web-javascript-geometry"; evidence.lifetime = .keepAlways; add(evidence)
        let hierarchy = XCTAttachment(string: application.debugDescription)
        hierarchy.name = "current-fixture-hierarchy"; hierarchy.lifetime = .keepAlways; add(hierarchy)
    }
}
