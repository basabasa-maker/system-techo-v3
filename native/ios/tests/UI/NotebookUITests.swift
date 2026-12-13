import XCTest

final class NotebookUITests: XCTestCase {
    private var application: XCUIApplication!
    private var baseURL: String!
    override func setUpWithError() throws {
        continueAfterFailure = false
        guard let raw = ProcessInfo.processInfo.environment["BASABASA_TEST_BASE_URL"],
              let url = URL(string: raw), url.scheme == "http", url.host == "127.0.0.1", url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) == "native-fixture", url.hasDirectoryPath else {
            throw XCTSkip("An explicit isolated 127.0.0.1 fixture URL is required; production is never launched by UI checks.")
        }
        baseURL = raw
        application = XCUIApplication()
        application.launchEnvironment["BASABASA_TEST_BASE_URL"] = raw
        application.launchEnvironment["BASABASA_TEST_FRESH_STORE"] = "1"
        application.launch()
    }
    override func tearDownWithError() throws {
        XCUIDevice.shared.orientation = .portrait
        application?.terminate()
    }
    func testInitialChoiceAndSkipCancellation() throws {
        let importing = application.buttons["native-open-transfer"]
        XCTAssertTrue(importing.waitForExistence(timeout: 8))
        application.buttons["native-skip"].tap()
        let alert = application.alerts["引き継がずに始めますか？"]
        XCTAssertTrue(alert.waitForExistence(timeout: 3)); alert.buttons["戻る"].tap()
        XCTAssertTrue(importing.exists)
        XCTAssertFalse(application.webViews.textViews["Fixture draft"].exists)
    }
    func testSkipUsesFullWindowAndKeepsDraftAcrossRotation() throws {
        try startEmptyFixture()
        let web = application.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 8))
        let originalWebView = web.identifier
        XCTAssertTrue(originalWebView.hasPrefix("native-webview-"))
        assertFullWindow(web)
        XCTAssertLessThan(application.windows.firstMatch.frame.width, application.windows.firstMatch.frame.height, "The actual initial window must be portrait")
        XCTAssertEqual(application.statusBars.count, 0)
        let workerProbe = application.webViews.textFields["SW probe"]
        XCTAssertTrue(workerProbe.waitForExistence(timeout: 12))
        let registered = NSPredicate(format: "value == %@", "SW registered")
        expectation(for: registered, evaluatedWith: workerProbe)
        waitForExpectations(timeout: 12)
        attach("full-window-portrait")
        let draft = web.textViews["Fixture draft"]
        XCTAssertTrue(draft.waitForExistence(timeout: 8)); assertContentWidth(draft, web: web); draft.tap()
        let alphabet = application.keyboards.buttons["ABC"]
        if alphabet.exists { alphabet.tap() }
        draft.typeText("synthetic draft retained")
        XCTAssertTrue((draft.value as? String)?.contains("synthetic draft retained") == true, "Fixture input must actually receive text before preservation is tested")
        application.buttons["native-menu"].tap()
        let toggle = application.buttons["時計を表示する"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 3)); toggle.tap()
        application.buttons["native-menu"].tap(); application.buttons["全画面表示にする"].tap()
        XCTAssertTrue((draft.value as? String)?.contains("synthetic draft retained") == true)
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(1)
        attach("requested-landscape-actual")
        XCTAssertGreaterThan(application.windows.firstMatch.frame.width, application.windows.firstMatch.frame.height, "Setting XCUIDevice orientation alone does not prove the actual window rotated")
        assertFullWindow(web)
        assertContentWidth(draft, web: web)
        XCTAssertEqual(web.identifier, originalWebView)
        attach("full-window-landscape")
        XCTAssertTrue((draft.value as? String)?.contains("synthetic draft retained") == true)
        XCUIDevice.shared.orientation = .portrait
        sleep(1)
        XCTAssertLessThan(application.windows.firstMatch.frame.width, application.windows.firstMatch.frame.height)
        XCTAssertEqual(web.identifier, originalWebView)
        XCTAssertTrue((draft.value as? String)?.contains("synthetic draft retained") == true)
    }
    func testTransferPageLoadsAndNativePickerCanCancel() throws {
        application.buttons["native-open-transfer"].tap()
        let pick = application.webViews.buttons["引き継ぎファイルを選ぶ"]
        XCTAssertTrue(pick.waitForExistence(timeout: 15))
        pick.tap()
        let cancel = application.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "キャンセル", "Cancel")).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 8)); attach("native-file-picker"); cancel.tap()
        XCTAssertTrue(pick.waitForExistence(timeout: 5))
        XCTAssertFalse(application.webViews.textViews["Fixture draft"].exists)
    }
    func testBlobDownloadShowsNativeShareAndCancelPreservesDraft() throws {
        try startEmptyFixture()
        let web = application.webViews.firstMatch, originalWebView = application.webViews.firstMatch.identifier
        let draft = web.textViews["Fixture draft"]
        XCTAssertEqual(draft.value as? String, "保持する原稿")
        let export = web.buttons["PNGを書き出す"]
        XCTAssertTrue(export.waitForExistence(timeout: 8)); export.tap()
        let share = application.otherElements["ActivityListView"]
        XCTAssertTrue(share.waitForExistence(timeout: 10))
        attach("native-download-share")
        let dismiss = application.otherElements["PopoverDismissRegion"]
        XCTAssertTrue(dismiss.waitForExistence(timeout: 5))
        let hierarchy = XCTAttachment(string: application.debugDescription)
        hierarchy.name = "native-share-hierarchy"; hierarchy.lifetime = .keepAlways; add(hierarchy)
        let close = application.buttons["header.closeButton"]
        if close.exists {
            close.tap() // Observed in the expanded Duo OS share hierarchy.
        } else {
            dismiss.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.25)).tap()
        }
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: share)
        waitForExpectations(timeout: 5)
        sleep(1)
        XCTAssertTrue(draft.waitForExistence(timeout: 5)); XCTAssertEqual(draft.value as? String, "保持する原稿"); XCTAssertEqual(web.identifier, originalWebView)
        attach("native-download-cancelled-original-draft")
    }
    func testVerifiedTransferActivatesUUIDAndSurvivesRelaunch() throws {
        application.terminate()
        application.launchEnvironment["BASABASA_TEST_IMPORT_FIXTURE"] = "1"
        application.launch()
        let importing = application.buttons["native-open-transfer"]
        XCTAssertTrue(importing.waitForExistence(timeout: 8)); importing.tap()
        let pick = application.webViews.buttons["引き継ぎファイルを選ぶ"]
        XCTAssertTrue(pick.waitForExistence(timeout: 15)); pick.tap()
        let commit = application.webViews.buttons["内容を確認して取り込む"]
        XCTAssertTrue(commit.waitForExistence(timeout: 10)); attach("native-transfer-inspected")
        commit.tap()
        let activate = application.webViews.buttons["確認済みのデータで手帳を開く"]
        XCTAssertTrue(activate.waitForExistence(timeout: 15)); attach("native-transfer-verified")
        activate.tap()
        let draft = application.webViews.textViews["Fixture draft"]
        XCTAssertTrue(draft.waitForExistence(timeout: 15)); XCTAssertEqual(draft.value as? String, "引き継いだ原稿")
        attach("native-transfer-adopted")
        application.terminate(); application.launchEnvironment["BASABASA_TEST_FRESH_STORE"] = "0"; application.launch()
        let resumed = application.webViews.textViews["Fixture draft"]
        XCTAssertTrue(resumed.waitForExistence(timeout: 15)); XCTAssertEqual(resumed.value as? String, "引き継いだ原稿")
        XCTAssertFalse(application.buttons["native-open-transfer"].exists)
        attach("native-transfer-relaunched")
    }
    func testTransferHTTPFailureShowsNativeRetry() throws {
        application.terminate()
        application.launchEnvironment["BASABASA_TEST_BASE_URL"] = baseURL + "missing/"
        application.launch()
        let importing = application.buttons["native-open-transfer"]
        XCTAssertTrue(importing.waitForExistence(timeout: 8)); importing.tap()
        XCTAssertTrue(application.buttons["native-retry"].waitForExistence(timeout: 15))
        XCTAssertTrue(application.staticTexts["native-status"].label.contains("画面を読み込めませんでした"))
        XCTAssertFalse(application.webViews.textViews["Fixture draft"].exists)
        attach("native-load-failure")
    }
    private func attach(_ name: String) {
        let attachment = XCTAttachment(screenshot: application.screenshot()); attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
        let dimensions = XCTAttachment(string: "window=\(application.windows.firstMatch.frame) web=\(application.webViews.firstMatch.frame)")
        dimensions.name = name + "-actual-dimensions"; dimensions.lifetime = .keepAlways; add(dimensions)
    }
    private func startEmptyFixture() throws {
        let skip = application.buttons["native-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 8)); skip.tap()
        let alert = application.alerts["引き継がずに始めますか？"]
        XCTAssertTrue(alert.waitForExistence(timeout: 3)); alert.buttons["引き継がずに始める"].tap()
        XCTAssertTrue(application.webViews.textViews["Fixture draft"].waitForExistence(timeout: 15))
    }
    private func assertContentWidth(_ field: XCUIElement, web: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(field.frame.minX, web.frame.minX + 20, accuracy: 2, file: file, line: line)
        XCTAssertEqual(field.frame.width, web.frame.width - 40, accuracy: 2, file: file, line: line)
    }
    private func assertFullWindow(_ web: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let window = application.windows.firstMatch.frame, bounds = web.frame
        XCTAssertEqual(bounds.minX, window.minX, accuracy: 1, file: file, line: line)
        XCTAssertEqual(bounds.minY, window.minY, accuracy: 1, file: file, line: line)
        XCTAssertEqual(bounds.width, window.width, accuracy: 1, file: file, line: line)
        XCTAssertEqual(bounds.height, window.height, accuracy: 1, file: file, line: line)
    }
}
