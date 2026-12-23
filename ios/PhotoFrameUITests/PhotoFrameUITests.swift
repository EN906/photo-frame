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

    /// The Photos app asks whether it may send notifications; that question would cover everything else.
    private func answerSystemQuestions() {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let no = button("不允許", "Don’t Allow", in: springboard)
        if no.waitForExistence(timeout: 3) { no.tap(); pause(1) }
    }

    private func launch() {
        app.launch()
        answerSystemQuestions()
        XCTAssertTrue(app.buttons["選擇照片"].firstMatch.waitForExistence(timeout: 120), "the app is ready")
        pause(2)
    }

    private func photos(in place: XCUIApplication) -> XCUIElementQuery {
        place.images.matching(NSPredicate(format: "identifier == 'PXGGridLayout-Info' OR label BEGINSWITH '照片，' OR label BEGINSWITH '照片, ' OR label BEGINSWITH 'Photo, '"))
    }

    private func choose(_ indexes: [Int]) {
        button("選擇照片", "Choose Photos", in: app).tap()
        XCTAssertTrue(photos(in: app).firstMatch.waitForExistence(timeout: 40), "the picker shows photos")
        pause(1.5)
        for i in indexes { photos(in: app).element(boundBy: i).tap(); pause(0.5) }
        shot("picker")
        let add = button("加入", "完成", "Add", "Done", in: app)
        if !add.exists { print("PICKER", app.debugDescription) }
        add.tap()
        XCTAssertTrue(button("儲存", "Save", in: app).waitForExistence(timeout: 90), "the photos are in the editor")
        pause(4)
    }

    private func onPage(_ label: String) -> XCUIElement {
        app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    private func tab(_ name: String, wait: Double = 2.2) {
        app.buttons["tab-" + name].tap()
        pause(wait)
    }

    /// Asks for a picture of the screen while a finger is still down, which a test cannot take itself. Whoever runs the
    /// tests can make this folder and take one whenever a file turns up in it (see ios.yml).
    private func look(_ name: String) { try? Data().write(to: URL(filePath: "/tmp/photoframe-look/" + name)) }

    /// Two fingers enlarge the photo, holding the button shows the original, and what a finger paints stays sharp.
    private func fingersOnThePhoto() {
        let photo = onPage("邊框預覽"), small = onPage("縮回原本大小")
        photo.pinch(withScale: 3, velocity: 3)
        XCTAssertTrue(small.waitForExistence(timeout: 5), "two fingers enlarge the photo")
        pause(1.5)
        shot("zoomed")
        small.tap()
        pause(1)
        XCTAssertFalse(small.exists, "the button makes it small again")
        look("original")
        onPage("按住看原圖").press(forDuration: 10)
        pause(1)

        let sharp = onPage("塗成清楚")
        for _ in 0..<6 where !sharp.isHittable { app.webViews.firstMatch.swipeUp(); pause(1) }
        sharp.tap()
        let done = onPage("完成"), undo = onPage("退一筆")
        XCTAssertTrue(done.waitForExistence(timeout: 20), "the brush is out")
        pause(2)
        shot("brush")
        XCTAssertGreaterThanOrEqual(done.frame.minY, photo.frame.maxY - 1, "its buttons are below the photo")
        XCTAssertFalse(undo.isEnabled, "nothing is painted yet")
        look("painting")
        let from = photo.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.25)), to = photo.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.35))
        from.press(forDuration: 0.1, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 8)
        pause(2)
        shot("painted")
        XCTAssertTrue(undo.isEnabled, "a stroke is there")
        done.tap()
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: done)
        waitForExpectations(timeout: 20)
        pause(5)
    }

    // MARK: Tests

    func testTouchLab() throws {
        let photo = onPage("邊框預覽"), done = onPage("完成"), sharp = onPage("塗成清楚")
        func told(_ name: String) {
            pause(1.5)
            let log = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'TL '")).firstMatch
            print("LAB", name, "bar", done.exists, "::", log.exists ? log.label.components(separatedBy: " | ").suffix(7).joined(separator: " | ") : "-")
        }
        for (n, v) in ["a", "f", "a", "f", "f"].enumerated() {
            app.terminate()
            app.launchEnvironment["LAB"] = v
            launch()
            choose([0])
            tab("dof", wait: 1.5)
            onPage("顯示：散景").tap()
            pause(6)
            let name = "\(n)\(v)"
            let aperture = app.webViews.sliders.matching(NSPredicate(format: "label BEGINSWITH '光圈'")).firstMatch, back = app.webViews.staticTexts["後面"].firstMatch
            for _ in 0..<4 where !aperture.isHittable || !back.isHittable { app.webViews.firstMatch.swipeUp(velocity: .slow); pause(1) }
            if n == 0 { print("SLIDERS", app.webViews.sliders.allElementsBoundByIndex.map { "\($0.label) \($0.frame)" }, "BACK", back.exists, back.frame) }
            // The knob stands at f/2.8; a finger takes it to the right.
            aperture.coordinate(withNormalizedOffset: CGVector(dx: 0.36, dy: 0.5)).press(forDuration: 0.15, thenDragTo: aperture.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5)), withVelocity: .slow, thenHoldForDuration: 0.3)
            pause(1)
            print("LAB", name, "aperture", aperture.value ?? "-")
            pause(2)
            back.tap()
            told(name + " slider, tap")
            back.tap()
            told(name + " slider, tap again")
            for _ in 0..<6 where !sharp.isHittable { app.webViews.firstMatch.swipeUp(); pause(1) }
            sharp.tap()
            guard done.waitForExistence(timeout: 20) else { told(name + " no bar"); shot(name); continue }
            pause(3)
            let from = photo.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.25)), to = photo.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.35))
            from.press(forDuration: 0.1, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 1)
            pause(3)
            done.tap()
            told(name + " stroke, tap")
            if done.exists { shot(name); done.tap(); told(name + " stroke, tap again") }
        }
    }

    func testChooseAdjustAndSave() throws {
        launch()
        shot("start")
        choose([0, 1])

        // Touch things on the page itself.
        tab("style")
        XCTAssertTrue(onPage("蜂蜜").waitForExistence(timeout: 15))
        onPage("蜂蜜").tap()
        pause(2)
        XCTAssertEqual(app.state, .runningForeground, "still running after a tap on the page")
        shot("look")
        tab("dof")
        onPage("顯示：散景").tap()
        pause(3)
        let working = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '景深中' OR label BEGINSWITH '計算景深' OR label == '準備計算景深'")).firstMatch
        for _ in 0..<120 where working.exists { pause(2) }
        XCTAssertFalse(working.exists, "the depth is worked out")
        pause(3)
        XCTAssertEqual(app.state, .runningForeground, "still running after the lens blur")
        shot("dof")
        fingersOnThePhoto()
        shot("dof-painted")
        tab("layout")
        onPage("顯示：畫框").tap()
        pause(5)
        XCTAssertEqual(app.state, .runningForeground, "still running after switching the frame on")
        shot("framed")
        guard app.state == .runningForeground else { return }
        app.webViews.firstMatch.swipeUp()
        pause(1)
        shot("scrolled")
        for name in ["photo", "fix", "filter", "text", "wm", "out"] {
            tab(name)
            shot("tab-" + name)
        }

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
        let done = app.descendants(matching: .any).matching(NSPredicate(format: "label == '已存到相簿'")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 40), "both are saved")
        pause(1)
        shot("saved")
        app.buttons["分享"].firstMatch.tap()
        pause(4)
        shot("share-out")
    }

    /// Everything on the screen with Chinese in it, for the walk through the app in English. What WebKit itself says
    /// about an area of the page ("Preview, 片段") follows the language of the simulator and does not count.
    private func chinese() -> [String] {
        app.debugDescription.split(separator: "\n").map {
            $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "(, |label: ')(橫幅|主要|片段|標籤頁面板|應用程式狀態)'", with: "'", options: .regularExpression)
        }.filter { $0.range(of: "[\u{4e00}-\u{9fff}]", options: .regularExpression) != nil }
    }

    /// On a phone set to another language the whole app is in English.
    func testEnglish() throws {
        app.launchArguments += ["-AppleLanguages", "(ja)", "-AppleLocale", "ja_JP"]
        app.launch()
        answerSystemQuestions()
        XCTAssertTrue(app.buttons["Choose Photos"].firstMatch.waitForExistence(timeout: 120), "a language the app does not speak gives English")
        app.terminate()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        XCTAssertTrue(app.buttons["Choose Photos"].firstMatch.waitForExistence(timeout: 120), "the app is ready")
        pause(3)
        shot("start")
        XCTAssertEqual(chinese(), [], "start")
        choose([0, 1])
        for name in ["photo", "fix", "dof", "style", "filter", "text", "wm", "layout", "out"] {
            tab(name)
            shot("tab-" + name)
            XCTAssertEqual(chinese(), [], name)
        }
        app.buttons["About"].firstMatch.tap()
        pause(1.5)
        shot("about")
        XCTAssertEqual(chinese(), [], "about")
        app.buttons["Privacy Policy"].firstMatch.tap()
        let sentence = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'no accounts, no ads'")).firstMatch
        XCTAssertTrue(sentence.waitForExistence(timeout: 60), "the policy opens")
        pause(1.5)
        shot("privacy")
        XCTAssertTrue(sentence.exists && app.windows.firstMatch.frame.contains(sentence.frame), "at its English part")
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["Choose Photos"].firstMatch.waitForExistence(timeout: 120), "the app is ready again")
        pause(2)
        shot("again")
        choose([1])
        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(app.buttons["save"].firstMatch.waitForExistence(timeout: 120), "the finished picture is shown")
        pause(4)
        shot("finished")
        XCTAssertEqual(chinese(), [], "finished")
    }

    /// From the Photos app through the share sheet into the editor.
    func testSharingFromPhotos() throws {
        guard #available(iOS 26, *) else { throw XCTSkip("the Photos app hides its grid from tests before iOS 26") }
        launch()
        let library = XCUIApplication(bundleIdentifier: "com.apple.mobileslideshow")
        library.launch()
        pause(5)
        answerSystemQuestions()
        for _ in 0..<3 {
            let go = button("繼續", "Continue", "以後再說", "Not Now", in: library)
            if go.waitForExistence(timeout: 4) { go.tap(); pause(2) }
        }
        answerSystemQuestions()
        guard photos(in: library).firstMatch.waitForExistence(timeout: 15) else { shot("library"); print("LIBRARY", library.debugDescription); XCTFail("no photo to share"); return }
        photos(in: library).firstMatch.tap()
        pause(3)
        if button("繼續", "Continue", in: library).exists { button("繼續", "Continue", in: library).tap(); pause(2) }
        let share = button("分享", "Share", in: library)
        guard share.waitForExistence(timeout: 10) else { shot("photo"); XCTFail("no share button"); return }
        share.tap()
        pause(5)
        shot("share-sheet")
        let mine = library.cells.matching(NSPredicate(format: "label == '照片調校'")).firstMatch
        guard mine.waitForExistence(timeout: 10) else { print("SHARE", library.debugDescription); XCTFail("not in the share sheet"); return }
        mine.tap()
        pause(7)
        shot("after-sharing")
        if app.state != .runningForeground { print("AFTER", library.debugDescription); app.activate() }
        XCTAssertTrue(app.buttons["儲存"].firstMatch.waitForExistence(timeout: 60), "the shared photo is in the editor")
        pause(3)
        shot("shared")
    }

    func testAbout() throws {
        launch()
        app.buttons["關於"].firstMatch.tap()
        pause(1.5)
        shot("about")
        app.buttons["隱私權政策"].firstMatch.tap()
        XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS '不會上傳'")).firstMatch.waitForExistence(timeout: 30), "the policy opens")
        shot("privacy")
    }

    /// Run after the simulator has been switched to dark mode.
    func testScreensForAppearance() throws {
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
        app.buttons["完成"].firstMatch.tap()
        pause(1)
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCUIDevice.shared.orientation = .landscapeLeft
            pause(3)
            tab("filter", wait: 3)
            shot("landscape")
            XCUIDevice.shared.orientation = .portrait
        }
    }
}
