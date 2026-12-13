import XCTest
import UIKit

// Uses real app modules and a synthetic same-origin API. This suite must never
// run with either the lightweight transfer fixture or the production URL.
final class FullAppNotebookUITests: XCTestCase {
    private var application: XCUIApplication!
    private var guiPoses: Bool { ProcessInfo.processInfo.environment["BASABASA_TEST_GUI_POSES"] == "1" }

    override func setUpWithError() throws {
        continueAfterFailure = false
        guard let raw = ProcessInfo.processInfo.environment["BASABASA_TEST_BASE_URL"],
              let url = URL(string: raw), url.scheme == "http", url.host == "127.0.0.1", url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) == "app-fixture", url.hasDirectoryPath else {
            throw XCTSkip("The synthetic /app-fixture/ real-module server is required.")
        }
        XCUIDevice.shared.orientation = .portrait
        application = XCUIApplication()
        application.launchEnvironment["BASABASA_TEST_BASE_URL"] = raw
        application.launchEnvironment["BASABASA_TEST_FRESH_STORE"] = "1"
        application.launch()
    }

    override func tearDownWithError() throws {
        XCUIDevice.shared.orientation = .portrait
        if ProcessInfo.processInfo.environment["BASABASA_TEST_KEEP_RUNNING"] != "1" { application?.terminate() }
    }

    func testFontScaleAndTabSelectionSurviveBackgroundActivation() throws {
        guard ProcessInfo.processInfo.environment["BASABASA_TEST_FONT_PROBE"] == "1" else {
            throw XCTSkip("The coordinator must explicitly enable the private font-probe fixture.")
        }
        let skip = application.buttons["native-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 8)); skip.tap()
        let confirmation = application.alerts["引き継がずに始めますか？"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 3)); confirmation.buttons["引き継がずに始める"].tap()
        for (label, tab) in [("習慣", "habit"), ("食事", "meal"), ("習慣", "habit"), ("食事", "meal"), ("メモ", "memo")] {
            let button = application.webViews.buttons[label].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout: 10)); button.tap()
            let probe = try fontProbe(expectedTab: tab)
            XCTAssertEqual(probe["active"] as? String, tab)
            XCTAssertEqual(probe["shown"] as? String, tab)
        }
        let memo = application.webViews.staticTexts["Duo検証用メモ"].firstMatch
        XCTAssertTrue(memo.waitForExistence(timeout: 15)); memo.tap()
        let editor = application.webViews.textViews["メモ本文"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        let web = application.webViews.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-webview-")).firstMatch
        let webID = web.identifier, baseline = try fontProbe(expectedTab: "memo")
        XCTAssertEqual(baseline["rootAdjust"] as? String, "100%")
        XCTAssertEqual(baseline["paneAdjust"] as? String, "100%")
        XCTAssertNotNil(baseline["editorFont"] as? String)
        XCTAssertNotNil(baseline["editorRangeHeight"] as? Double)
        for seconds in [2, 2, 21] {
            XCUIDevice.shared.press(.home)
            sleep(UInt32(seconds))
            application.activate()
            let after = try fontProbe(expectedTab: "memo")
            XCTAssertEqual(web.identifier, webID, "App resume must keep the same WKWebView")
            for key in ["documentToken", "paneToken", "rootFont", "paneTabFont", "editorFont", "rootAdjust", "paneAdjust"] {
                XCTAssertEqual(after[key] as? String, baseline[key] as? String, "Resume changed " + key)
            }
            XCTAssertEqual(try XCTUnwrap(after["editorRangeHeight"] as? Double), try XCTUnwrap(baseline["editorRangeHeight"] as? Double), accuracy: 0.5)
            XCTAssertEqual(try XCTUnwrap(after["visualScale"] as? Double), try XCTUnwrap(baseline["visualScale"] as? Double), accuracy: 0.01)
            XCTAssertTrue((editor.value as? String)?.contains("合成の原稿") == true)
            attach("font-scale-after-background-" + String(seconds))
        }
    }

    private func fontProbe(expectedTab: String) throws -> [String: Any] {
        let field = application.webViews.textFields["App font probe"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        let ready = NSPredicate { element, _ in
            guard let field = element as? XCUIElement,
                  let bytes = (field.value as? String)?.data(using: .utf8),
                  let json = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any] else { return false }
            return json["ready"] as? Bool == true && json["active"] as? String == expectedTab && json["shown"] as? String == expectedTab
        }
        expectation(for: ready, evaluatedWith: field)
        waitForExpectations(timeout: 10)
        let bytes = try XCTUnwrap((field.value as? String)?.data(using: .utf8))
        let probe = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        let evidence = XCTAttachment(data: bytes, uniformTypeIdentifier: "public.json")
        evidence.name = "native-font-resume-probe"; evidence.lifetime = .keepAlways; add(evidence)
        return probe
    }

    func testInformationPopupKeepsActiveMemoDraft() throws {
        let skip = application.buttons["native-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 8)); skip.tap()
        let confirmation = application.alerts["引き継がずに始めますか？"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 3)); confirmation.buttons["引き継がずに始める"].tap()
        let memo = application.webViews.staticTexts["Duo検証用メモ"].firstMatch
        XCTAssertTrue(memo.waitForExistence(timeout: 20)); memo.tap()
        let editor = application.webViews.textViews["メモ本文"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 12)); editor.tap()
        let alphabet = application.keyboards.buttons["ABC"]
        if alphabet.exists { alphabet.tap() }
        let marker = "popup-draft-" + UUID().uuidString
        editor.typeText(" " + marker)
        XCTAssertTrue((editor.value as? String)?.contains(marker) == true)
        let web = application.webViews.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-webview-")).firstMatch
        let identity = web.identifier, token = try XCTUnwrap(layoutProbe()["editorToken"] as? String)
        application.webViews.buttons["設定"].firstMatch.tap()
        let privacy = application.webViews.links["プライバシーポリシー"].firstMatch
        XCTAssertTrue(privacy.waitForExistence(timeout: 5)); privacy.tap()
        // Fixture mode refuses external browser opening. The user gesture
        // still exercises the real target=_blank WKUIDelegate entry point.
        let close = application.webViews.buttons["閉じる"].firstMatch
        XCTAssertTrue(close.waitForExistence(timeout: 5)); close.tap()
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        XCTAssertEqual(web.identifier, identity)
        XCTAssertEqual(try layoutProbe()["editorToken"] as? String, token)
        XCTAssertTrue((editor.value as? String)?.contains(marker) == true)
        attach("information-popup-original-draft-retained")
    }

    func testPrepareSyntheticMemoForReadOnlyLayoutInspection() throws {
        guard ProcessInfo.processInfo.environment["BASABASA_TEST_KEEP_RUNNING"] == "1" else {
            throw XCTSkip("The coordinator must explicitly request a retained synthetic inspection app.")
        }
        let skip = application.buttons["native-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 8)); skip.tap()
        let confirmation = application.alerts["引き継がずに始めますか？"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 3)); confirmation.buttons["引き継がずに始める"].tap()
        let memo = application.webViews.staticTexts["Duo検証用メモ"].firstMatch
        XCTAssertTrue(memo.waitForExistence(timeout: 20)); memo.tap()
        let editor = application.webViews.textViews["メモ本文"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 12)); editor.tap()
        let alphabet = application.keyboards.buttons["ABC"]
        if alphabet.exists { alphabet.tap() }
        let marker = "resize-inspection-" + UUID().uuidString
        editor.typeText(" " + marker)
        XCTAssertTrue((editor.value as? String)?.contains(marker) == true)
        let web = application.webViews.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-webview-")).firstMatch
        let before = try layoutProbe()
        try assertLayout(before, editor: editor, web: web)
        if ProcessInfo.processInfo.environment["BASABASA_TEST_LAYOUT_REPRO"] == "1" {
            let identity = web.identifier, token = try XCTUnwrap(before["editorToken"] as? String)
            let baseline = try nativeGeometry(name: "before-resize")
            let checkpoint = try XCTUnwrap(baseline["checkpoint"] as? Int)
            print("BASABASA_RESIZE_REQUEST:enter-exit-restore-physical-display-then-observe")
            let control = application.buttons["native-menu"]
            let observed = NSPredicate { element, _ in
                guard let control = element as? XCUIElement,
                      let bytes = (control.value as? String)?.data(using: .utf8),
                      let value = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
                      let next = value["checkpoint"] as? Int else { return false }
                return next > checkpoint
            }
            expectation(for: observed, evaluatedWith: control)
            waitForExpectations(timeout: 90)
            let after = try nativeGeometry(name: "after-resize")
            let nativeWindow = try XCTUnwrap(after["window"] as? [String: Double])
            let nativeWeb = try XCTUnwrap(after["webBounds"] as? [String: Double])
            let js = try XCTUnwrap(after["javascript"] as? [String: Any])
            XCTAssertEqual(try XCTUnwrap(nativeWeb["width"]), try XCTUnwrap(nativeWindow["width"]), accuracy: 2)
            XCTAssertEqual(try XCTUnwrap(js["innerWidth"] as? Double), try XCTUnwrap(nativeWeb["width"]), accuracy: 2, "Real WebKit viewport must recover without replacement or dimension spoofing")
            let current = try layoutProbe()
            XCTAssertEqual(current["editorToken"] as? String, token)
            XCTAssertEqual(web.identifier, identity)
            XCTAssertTrue((editor.value as? String)?.contains(marker) == true)
            try assertLayout(current, editor: editor, web: web)
        }
    }

    private func nativeGeometry(name: String) throws -> [String: Any] {
        let bytes = try XCTUnwrap((application.buttons["native-menu"].value as? String)?.data(using: .utf8))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        let evidence = XCTAttachment(data: bytes, uniformTypeIdentifier: "public.json")
        evidence.name = name + "-native-window-web-javascript"; evidence.lifetime = .keepAlways; add(evidence)
        return json
    }

    func testRealMemoUsesAvailableWidthAndKeepsDraftAcrossRotation() throws {
        let skip = application.buttons["native-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 8)); skip.tap()
        let confirmation = application.alerts["引き継がずに始めますか？"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 3)); confirmation.buttons["引き継がずに始める"].tap()
        let memo = application.webViews.staticTexts["Duo検証用メモ"].firstMatch
        XCTAssertTrue(memo.waitForExistence(timeout: 20)); memo.tap()
        let editor = application.webViews.textViews["メモ本文"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 12))
        XCTAssertTrue((editor.value as? String)?.contains("合成の原稿") == true)
        let web = application.webViews.matching(NSPredicate(format: "identifier BEGINSWITH %@", "native-webview-")).firstMatch
        XCTAssertTrue(web.exists)
        let originalWebID = web.identifier
        if guiPoses { try requestPose(.portrait, name: "open-portrait-initial", expanded: true) }
        let before = try layoutProbe()
        let editorToken = try XCTUnwrap(before["editorToken"] as? String)
        XCTAssertFalse(editorToken.isEmpty)
        try assertLayout(before, editor: editor, web: web)
        XCTAssertEqual(application.statusBars.count, 0)
        XCTAssertLessThan(application.windows.firstMatch.frame.width, application.windows.firstMatch.frame.height)
        attach("real-memo-portrait")

        editor.tap()
        let alphabet = application.keyboards.buttons["ABC"]
        if alphabet.exists { alphabet.tap() }
        let authoredMarker = "native-draft-" + UUID().uuidString
        editor.typeText(" " + authoredMarker)
        XCTAssertTrue((editor.value as? String)?.contains(authoredMarker) == true)

        let rotations: [(UIDeviceOrientation, String)] = guiPoses ? [(.landscapeLeft, "open-landscape"), (.portrait, "open-portrait-restored")] : [(.landscapeLeft, "landscape-left"), (.landscapeRight, "landscape-right"), (.portrait, "portrait-restored")]
        for (orientation, name) in rotations {
            try requestPose(orientation, name: name)
            let probe = try layoutProbe()
            attach("requested-real-memo-" + name)
            if orientation.isLandscape {
                XCTAssertGreaterThan(application.windows.firstMatch.frame.width, application.windows.firstMatch.frame.height, "A requested orientation must change the actual window dimensions")
            } else {
                XCTAssertLessThan(application.windows.firstMatch.frame.width, application.windows.firstMatch.frame.height)
            }
            XCTAssertEqual(web.identifier, originalWebID)
            XCTAssertTrue((editor.value as? String)?.contains(authoredMarker) == true)
            XCTAssertEqual(probe["editorToken"] as? String, editorToken, "Rotation must retain the actual CodeMirror content element")
            try assertLayout(probe, editor: editor, web: web)
            XCTAssertEqual(application.statusBars.count, 0)
            attach("real-memo-" + name)
        }

        try requestPose(.landscapeLeft, name: "open-landscape-for-split")
        let split = application.webViews.switches["2画面にする"].firstMatch
        XCTAssertTrue(split.waitForExistence(timeout: 5)); split.tap()
        let splitProbe = try layoutProbe(expectedLayout: "split")
        XCTAssertEqual(splitProbe["editorToken"] as? String, editorToken)
        XCTAssertEqual(web.identifier, originalWebID)
        XCTAssertTrue((editor.value as? String)?.contains(authoredMarker) == true)
        try assertLayout(splitProbe, editor: editor, web: web, split: true)
        attach("real-memo-two-panes")
        let single = application.webViews.switches["1画面にする"].firstMatch
        XCTAssertTrue(single.waitForExistence(timeout: 5)); single.tap()
        let singleProbe = try layoutProbe(expectedLayout: "single")
        XCTAssertEqual(singleProbe["editorToken"] as? String, editorToken)
        XCTAssertEqual(web.identifier, originalWebID)
        XCTAssertTrue((editor.value as? String)?.contains(authoredMarker) == true)
        try assertLayout(singleProbe, editor: editor, web: web)
        attach("real-memo-single-pane-restored")

        if guiPoses {
            try requestPose(.portrait, name: "closed-portrait", expanded: false)
            let closed = try layoutProbe(expectedLayout: "single")
            XCTAssertEqual(closed["editorToken"] as? String, editorToken)
            XCTAssertEqual(web.identifier, originalWebID)
            XCTAssertTrue((editor.value as? String)?.contains(authoredMarker) == true)
            try assertLayout(closed, editor: editor, web: web)
            attach("real-memo-closed-portrait")
            try requestPose(.portrait, name: "reopened-portrait", expanded: true)
            let reopened = try layoutProbe(expectedLayout: "single")
            XCTAssertEqual(reopened["editorToken"] as? String, editorToken)
            XCTAssertEqual(web.identifier, originalWebID)
            XCTAssertTrue((editor.value as? String)?.contains(authoredMarker) == true)
            try assertLayout(reopened, editor: editor, web: web)
            attach("real-memo-reopened-portrait")
        }
    }

    private func requestPose(_ orientation: UIDeviceOrientation, name: String, expanded: Bool? = nil) throws {
        if !guiPoses {
            XCUIDevice.shared.orientation = orientation
            sleep(1)
            return
        }
        // Device Hub 27.2's real Open/Closed/Rotate controls are operated by
        // the test coordinator. XCTest measures the app after that action;
        // merely assigning XCUIDevice.orientation is insufficient on Duo.
        print("BASABASA_GUI_POSE_REQUEST:" + name)
        let condition = NSPredicate { element, _ in
            guard let window = element as? XCUIElement else { return false }
            let frame = window.frame
            guard orientation.isLandscape ? frame.width > frame.height : frame.height > frame.width else { return false }
            if let expanded { return expanded ? min(frame.width, frame.height) >= 600 : min(frame.width, frame.height) < 600 }
            return true
        }
        expectation(for: condition, evaluatedWith: application.windows.firstMatch)
        waitForExpectations(timeout: 90)
        sleep(1)
    }

    private func layoutProbe(expectedLayout: String? = nil) throws -> [String: Any] {
        let field = application.webViews.textFields["App layout probe"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        let ready = NSPredicate { element, _ in
            guard let field = element as? XCUIElement,
                  let value = field.value as? String, let bytes = value.data(using: .utf8),
                  let json = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any] else { return false }
            return json["ready"] as? Bool == true && json["editorToken"] as? String != nil &&
                (expectedLayout == nil || json["layout"] as? String == expectedLayout)
        }
        expectation(for: ready, evaluatedWith: field)
        waitForExpectations(timeout: 10)
        let bytes = try XCTUnwrap((field.value as? String)?.data(using: .utf8))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        var recorded = json
        let frame = application.windows.firstMatch.frame
        recorded["nativeWindow"] = ["x": frame.minX, "y": frame.minY, "width": frame.width, "height": frame.height]
        let evidence = XCTAttachment(data: try JSONSerialization.data(withJSONObject: recorded, options: [.sortedKeys, .prettyPrinted]), uniformTypeIdentifier: "public.json")
        evidence.name = "real-app-actual-layout"; evidence.lifetime = .keepAlways; add(evidence)
        return json
    }

    private func assertLayout(_ probe: [String: Any], editor: XCUIElement, web: XCUIElement, split: Bool = false, file: StaticString = #filePath, line: UInt = #line) throws {
        let window = application.windows.firstMatch.frame
        XCTAssertEqual(web.frame.minX, window.minX, accuracy: 1, file: file, line: line)
        XCTAssertEqual(web.frame.minY, window.minY, accuracy: 1, file: file, line: line)
        XCTAssertEqual(web.frame.width, window.width, accuracy: 1, file: file, line: line)
        XCTAssertEqual(web.frame.height, window.height, accuracy: 1, file: file, line: line)
        let stage = try XCTUnwrap(probe["stage"] as? [String: Any])
        let content = try XCTUnwrap(probe["editor"] as? [String: Any])
        let stageX = try XCTUnwrap(stage["x"] as? Double), stageWidth = try XCTUnwrap(stage["width"] as? Double)
        let contentX = try XCTUnwrap(content["x"] as? Double), contentWidth = try XCTUnwrap(content["width"] as? Double)
        let viewportWidth = try XCTUnwrap(probe["viewportWidth"] as? Double)
        let safeLeft = try XCTUnwrap(probe["safeLeft"] as? Double), safeRight = try XCTUnwrap(probe["safeRight"] as? Double)
        XCTAssertEqual(viewportWidth, Double(web.frame.width), accuracy: 2, file: file, line: line)
        // In the native shell, only top controls avoid the physical camera.
        // The document below it must use the whole display, including Closed
        // mode's region below the right-side camera clearance.
        XCTAssertEqual(stageX, 0, accuracy: 2, file: file, line: line)
        XCTAssertEqual(stageWidth, viewportWidth, accuracy: 2, file: file, line: line)
        let headerControls = try XCTUnwrap(probe["headerControls"] as? [[String: Double]])
        XCTAssertFalse(headerControls.isEmpty, file: file, line: line)
        for control in headerControls {
            let x = try XCTUnwrap(control["x"]), width = try XCTUnwrap(control["width"])
            XCTAssertGreaterThanOrEqual(x, safeLeft - 2, file: file, line: line)
            XCTAssertLessThanOrEqual(x + width, viewportWidth - safeRight + 2, file: file, line: line)
        }
        let topbars = try XCTUnwrap(probe["paneTopbarSafe"] as? [[String: Double]])
        XCTAssertFalse(topbars.isEmpty, file: file, line: line)
        for bar in topbars {
            let left = try XCTUnwrap(bar["left"]), right = try XCTUnwrap(bar["right"])
            let frameLeft = try XCTUnwrap(bar["frameLeft"]), frameRight = try XCTUnwrap(bar["frameRight"])
            // Tabs sit below the host header and use the entire pane width.
            XCTAssertEqual(left, frameLeft, accuracy: 2, file: file, line: line)
            XCTAssertEqual(right, frameRight, accuracy: 2, file: file, line: line)
        }
        let panes = try XCTUnwrap(probe["panes"] as? [[String: Double]])
        XCTAssertEqual(panes.count, split ? 2 : 1, file: file, line: line)
        XCTAssertEqual(panes.reduce(0) { $0 + ($1["width"] ?? 0) }, stageWidth, accuracy: 2, file: file, line: line)
        let stageY = try XCTUnwrap(stage["y"] as? Double), stageHeight = try XCTUnwrap(stage["height"] as? Double)
        for pane in panes {
            let x = try XCTUnwrap(pane["x"]), y = try XCTUnwrap(pane["y"])
            let width = try XCTUnwrap(pane["width"]), height = try XCTUnwrap(pane["height"])
            XCTAssertGreaterThanOrEqual(x, stageX - 2, file: file, line: line)
            XCTAssertLessThanOrEqual(x + width, stageX + stageWidth + 2, file: file, line: line)
            XCTAssertEqual(y, stageY, accuracy: 2, file: file, line: line)
            XCTAssertEqual(height, stageHeight, accuracy: 2, file: file, line: line)
        }
        let editorPane = try XCTUnwrap(panes.first { abs(($0["x"] ?? -1) - contentX) <= 2 })
        XCTAssertEqual(contentWidth, try XCTUnwrap(editorPane["width"]), accuracy: 2, file: file, line: line)
        XCTAssertEqual(Double(editor.frame.minX), Double(web.frame.minX) + contentX, accuracy: 3, file: file, line: line)
        XCTAssertEqual(Double(editor.frame.width), contentWidth, accuracy: 3, file: file, line: line)
        XCTAssertGreaterThan(try XCTUnwrap(content["height"] as? Double), 10, file: file, line: line)
        if viewportWidth < 600 && safeRight > 0 {
            XCTAssertEqual(contentWidth, viewportWidth, accuracy: 2, "Closed paper must extend below the camera instead of losing a full-height safe-area strip", file: file, line: line)
        }
    }

    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: application.screenshot())
        attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
    }
}
