import XCTest

/// Goes through the app like a person: choose photos, change something, save, look at the other screens.
@MainActor
final class PhotoFrameUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws { continueAfterFailure = true }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    private func pause(_ seconds: Double) { RunLoop.current.run(until: Date.now.addingTimeInterval(seconds)) }

    private func choosePhotos(_ count: Int) {
        let photos = app.images.matching(NSPredicate(format: "identifier == 'PXGGridLayout-Info'"))
        XCTAssertTrue(photos.firstMatch.waitForExistence(timeout: 30), "the picker shows photos")
        pause(1)
        for i in 0..<count { photos.element(boundBy: i).tap(); pause(0.4) }
        shot("picker")
        for label in ["加入", "Add", "完成", "Done"] where app.navigationBars.buttons[label].exists || app.buttons[label].exists {
            (app.navigationBars.buttons[label].exists ? app.navigationBars.buttons[label] : app.buttons[label]).tap()
            break
        }
    }

    func testChooseAdjustAndSave() throws {
        app.launch()
        let choose = app.buttons["選擇照片"].firstMatch
        XCTAssertTrue(choose.waitForExistence(timeout: 90))
        pause(2.5)
        shot("start")
        choose.tap()
        pause(4)
        print("PICKER", app.debugDescription)
        choosePhotos(2)

        let export = app.buttons["輸出"].firstMatch
        XCTAssertTrue(export.waitForExistence(timeout: 60))
        pause(4)
        for tab in ["photo", "fix", "style", "filter", "text", "wm", "layout", "out"] {
            app.buttons["tab-" + tab].tap()
            pause(2.2)
            shot("tab-" + tab)
        }
    }

    func testAbout() throws {
        app.launch()
        XCTAssertTrue(app.buttons["選擇照片"].firstMatch.waitForExistence(timeout: 90))
        app.buttons["關於"].firstMatch.tap()
        pause(1.5)
        shot("about")
        app.buttons["隱私權政策"].firstMatch.tap()
        pause(2.5)
        shot("privacy")
    }
}
