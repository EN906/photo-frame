import XCTest

/// Goes through the app like a person: choose photos, change something, save, look at the other screens.
@MainActor
final class PhotoFrameUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws { continueAfterFailure = true }

    // MARK: Helpers

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    private func pause(_ seconds: Double) { RunLoop.current.run(until: Date.now.addingTimeInterval(seconds)) }

    private func button(_ labels: String..., in place: XCUIApplication) -> XCUIElement {
        place.buttons.matching(NSPredicate(format: "label IN %@", labels)).firstMatch
    }

    private func launch() {
        app.launch()
        XCTAssertTrue(app.buttons["選擇照片"].firstMatch.waitForExistence(timeout: 120), "the app is ready")
        pause(2)
    }

    private func photos(in place: XCUIApplication) -> XCUIElementQuery {
        place.images.matching(NSPredicate(format: "identifier == 'PXGGridLayout-Info'"))
    }

    private func choose(_ indexes: [Int]) {
        app.buttons["選擇照片"].firstMatch.tap()
        XCTAssertTrue(photos(in: app).firstMatch.waitForExistence(timeout: 40), "the picker shows photos")
        pause(1.5)
        for i in indexes { photos(in: app).element(boundBy: i).tap(); pause(0.5) }
        shot("picker")
        let add = button("加入", "完成", "Add", "Done", in: app)
        if !add.exists { print("PICKER", app.debugDescription) }
        add.tap()
        XCTAssertTrue(app.buttons["儲存"].firstMatch.waitForExistence(timeout: 90), "the photos are in the editor")
        pause(4)
    }

    private func tab(_ name: String, wait: Double = 2.2) {
        app.buttons["tab-" + name].tap()
        pause(wait)
    }

    // MARK: Tests

    func testChooseAdjustAndSave() throws {
        launch()
        shot("start")
        choose([0, 1])
        for name in ["photo", "fix", "style", "filter", "text", "wm", "layout", "out"] {
            tab(name)
            shot("tab-" + name)
        }

        // A frame on the first photo, then save both.
        tab("layout")
        app.webViews.switches.firstMatch.tap()
        pause(2.5)
        shot("framed")
        app.webViews.firstMatch.swipeUp()
        pause(1)
        shot("scrolled")
        app.buttons["儲存"].firstMatch.tap()
        pause(1)
        shot("save-menu")
        app.buttons["儲存全部 2 張"].firstMatch.tap()
        let save = app.buttons["save"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 120), "the finished pictures are shown")
        expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: save)
        waitForExpectations(timeout: 180)
        pause(2.5)
        shot("finished")
        save.tap()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let allow = button("允許", "好", "Allow", "OK", in: springboard)
        if allow.waitForExistence(timeout: 12) { shot("permission"); allow.tap() }
        XCTAssertTrue(app.staticTexts["已存到相簿"].firstMatch.waitForExistence(timeout: 40) || button("已存到相簿", in: app).exists, "both are saved")
        pause(1)
        shot("saved")
        app.buttons["分享"].firstMatch.tap()
        pause(4)
        shot("share-out")
    }

    /// What the Photos app offers for a photo: the way in from other apps.
    func testSharingFromPhotos() throws {
        launch()
        let library = XCUIApplication(bundleIdentifier: "com.apple.mobileslideshow")
        library.launch()
        pause(5)
        for _ in 0..<3 {
            let go = button("繼續", "Continue", "以後再說", "Not Now", in: library)
            if go.waitForExistence(timeout: 4) { go.tap(); pause(2) }
        }
        shot("library")
        guard photos(in: library).firstMatch.waitForExistence(timeout: 15) else { XCTFail("no photo to share"); return }
        photos(in: library).firstMatch.tap()
        pause(3)
        if button("繼續", "Continue", in: library).exists { button("繼續", "Continue", in: library).tap(); pause(2) }
        shot("photo")
        let share = button("分享", "Share", in: library)
        guard share.waitForExistence(timeout: 10) else { print("PHOTO", library.debugDescription); XCTFail("no share button"); return }
        share.tap()
        pause(5)
        shot("share-sheet")
        print("SHARE", library.debugDescription)
    }

    func testAbout() throws {
        launch()
        app.buttons["關於"].firstMatch.tap()
        pause(1.5)
        shot("about")
        app.buttons["隱私權政策"].firstMatch.tap()
        XCTAssertTrue(app.webViews.staticTexts["照片只在你的裝置上處理，不會上傳。"].firstMatch.waitForExistence(timeout: 30), "the policy opens")
        shot("privacy")
    }

    func testDarkAppearance() throws {
        XCUIDevice.shared.appearance = .dark
        defer { XCUIDevice.shared.appearance = .light }
        launch()
        shot("start")
        choose([2])
        tab("style")
        shot("style")
        tab("fix")
        shot("fix")
        app.buttons["儲存"].firstMatch.tap()
        XCTAssertTrue(app.buttons["save"].firstMatch.waitForExistence(timeout: 120))
        pause(2.5)
        shot("finished")
    }
}
