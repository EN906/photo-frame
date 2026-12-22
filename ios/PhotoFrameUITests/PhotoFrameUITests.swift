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

    /// What the Photos app offers for a photo: the way in from other apps.
    func testSharingFromPhotos() throws {
        app.launch()
        pause(3)
        let photos = XCUIApplication(bundleIdentifier: "com.apple.mobileslideshow")
        photos.launch()
        pause(5)
        for label in ["繼續", "Continue", "以後再說", "Not Now"] where photos.buttons[label].firstMatch.exists { photos.buttons[label].firstMatch.tap(); pause(2) }
        shot("photos")
        print("PHOTOS", photos.debugDescription)
        let first = photos.images.matching(NSPredicate(format: "identifier == 'PXGGridLayout-Info'")).firstMatch
        guard first.waitForExistence(timeout: 10) else { XCTFail("no photo to share"); return }
        first.tap()
        pause(2)
        let share = photos.buttons.matching(NSPredicate(format: "label IN {'分享', 'Share'}")).firstMatch
        guard share.waitForExistence(timeout: 10) else { shot("photo"); XCTFail("no share button"); return }
        share.tap()
        pause(4)
        shot("share-sheet")
        print("SHARE", photos.debugDescription)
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
