import XCTest

/// Shows the app's icon on the Home Screen. Only on the branch where icons are tried out.
@MainActor
final class HomeScreenTests: XCTestCase {
    func testIcon() throws {
        continueAfterFailure = true
        XCUIApplication().launch()
        sleep(4)
        XCUIDevice.shared.press(.home)
        sleep(3)
        let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let icon = board.icons.matching(NSPredicate(format: "label BEGINSWITH '參數邊框'")).firstMatch
        for _ in 0..<5 where !(icon.exists && icon.isHittable) { board.swipeLeft(); sleep(2) }
        XCTAssertTrue(icon.exists, "the icon is on the Home Screen")
        let screen = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screen.name = "home"
        screen.lifetime = .keepAlways
        add(screen)
        let alone = XCTAttachment(screenshot: icon.screenshot())
        alone.name = "icon"
        alone.lifetime = .keepAlways
        add(alone)
    }
}
