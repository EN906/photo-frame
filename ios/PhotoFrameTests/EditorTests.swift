import CoreLocation
import ImageIO
import UniformTypeIdentifiers
import WebKit
import XCTest
@testable import PhotoFrame

/// Runs inside the app: the real page in the real web view, from adding a photo to the finished file.
@MainActor
final class EditorTests: XCTestCase {
    private let model = EditorModel.shared

    override func setUp() async throws {
        try await wait("page ready") { self.model.isReady }
    }

    // MARK: Helpers

    private func wait(_ what: String, _ seconds: TimeInterval = 90, until isDone: @escaping @MainActor () -> Bool) async throws {
        let end = Date.now.addingTimeInterval(seconds)
        while !isDone() {
            guard Date.now < end else { XCTFail("timed out waiting for: " + what); throw CancellationError() }
            try await Task.sleep(for: .milliseconds(80))
        }
    }

    @discardableResult
    private func js(_ script: String) async throws -> Any? {
        try await model.web.view.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
    }

    private func number(_ script: String) async throws -> Double { (try await js(script) as? NSNumber)?.doubleValue ?? .nan }

    /// A drawn photo with a camera, a date and a place in it.
    private func photo(_ type: UTType, width: Int = 2400, height: Int = 1600, name: String) throws -> URL {
        let space = CGColorSpace(name: CGColorSpace.displayP3)!
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        for row in 0..<16 {
            for column in 0..<24 {
                context.setFillColor(CGColor(colorSpace: space, components: [CGFloat(column) / 24, CGFloat(row) / 16, 0.45, 1])!)
                context.fill(CGRect(x: column * width / 24, y: row * height / 16, width: width / 24 + 1, height: height / 16 + 1))
            }
        }
        let file = URL.temporaryDirectory.appending(path: name)
        try? FileManager.default.removeItem(at: file)
        let details: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: 0.9,
            kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "Apple", kCGImagePropertyTIFFModel: "iPhone 15 Pro Max"] as [CFString: Any],
            kCGImagePropertyExifDictionary: [
                kCGImagePropertyExifDateTimeOriginal: "2026:05:04 17:42:30", kCGImagePropertyExifOffsetTimeOriginal: "+08:00",
                kCGImagePropertyExifFNumber: 1.78, kCGImagePropertyExifExposureTime: 1.0 / 120, kCGImagePropertyExifISOSpeedRatings: [80],
                kCGImagePropertyExifFocalLength: 6.765, kCGImagePropertyExifFocalLenIn35mmFilm: 24,
            ] as [CFString: Any],
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 25.0339, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 121.5645, kCGImagePropertyGPSLongitudeRef: "E",
            ] as [CFString: Any],
        ]
        let target = try XCTUnwrap(CGImageDestinationCreateWithURL(file as CFURL, type.identifier as CFString, 1, nil), "cannot write \(type.identifier)")
        CGImageDestinationAddImage(target, context.makeImage()!, details as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(target))
        return file
    }

    private func properties(_ file: URL) throws -> [CFString: Any] {
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(file as CFURL, nil))
        return try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
    }

    private func removeAll() async throws {
        while model.photoCount > 0 {
            let before = model.photoCount
            try await js("document.getElementById('tab-photo').click(); document.querySelector('#panel-photo .card-h button').click()")
            try await wait("photo removed") { self.model.photoCount < before }
        }
    }

    private func export(all: Bool = false) async throws -> ExportJob {
        model.export(all: all)
        try await wait("export", 240) { self.model.job?.isFinished == true }
        let job = try XCTUnwrap(model.job)
        model.job = nil
        return job
    }

    // MARK: Tests

    func testPageLeavesItsBarsToTheApp() async throws {
        let visible = try await js("return ['.tabs', '.actions', '.top h1'].filter(s => document.querySelector(s).offsetParent !== null || getComputedStyle(document.querySelector(s)).display !== 'none' && document.querySelector(s).getClientRects().length > 0).join(' ')") as? String
        XCTAssertEqual(visible, "", "the website's own bars are hidden")
        let top = try await number("return parseFloat(getComputedStyle(document.documentElement).paddingTop)")
        let bottom = try await number("return parseFloat(getComputedStyle(document.documentElement).paddingBottom)")
        print("safe area seen by the page: top \(top), bottom \(bottom), window \(model.web.view.bounds.size), insets \(model.web.view.safeAreaInsets)")
        XCTAssertGreaterThan(top, 40, "the page starts below the navigation bar")
        XCTAssertGreaterThan(bottom, 40, "the page ends above the tab strip")
        let wide = try await number("return document.documentElement.scrollWidth - innerWidth")
        XCTAssertLessThanOrEqual(wide, 0, "nothing sticks out sideways")
        let p3 = try await js("return document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' }).getContextAttributes().colorSpace") as? String
        XCTAssertEqual(p3, "display-p3")
        let gl = try await js("return !!document.createElement('canvas').getContext('webgl2')") as? Bool
        XCTAssertEqual(gl, true)
    }

    func testFinishedFileKeepsSizeDateCameraAndPlace() async throws {
        try await removeAll()
        model.add([try PhotoIntake.adopt(try photo(.jpeg, name: "IMG_1001.JPG"))])
        try await wait("photo added") { self.model.photoCount == 1 }

        let plain = try await export()
        XCTAssertEqual(plain.failed, 0)
        let first = try XCTUnwrap(plain.photos.first)
        XCTAssertEqual([first.width, first.height], [2400, 1600], "without a frame the photo keeps its size")
        XCTAssertEqual(first.file.lastPathComponent, "IMG_1001_edit.jpg")
        XCTAssertEqual(first.kept, ["拍攝資訊", "位置"])
        let all = try properties(first.file)
        XCTAssertEqual(all[kCGImagePropertyPixelWidth] as? Int, 2400)
        XCTAssertEqual((all[kCGImagePropertyTIFFDictionary] as? [CFString: Any])?[kCGImagePropertyTIFFModel] as? String, "iPhone 15 Pro Max")
        XCTAssertEqual((all[kCGImagePropertyExifDictionary] as? [CFString: Any])?[kCGImagePropertyExifDateTimeOriginal] as? String, "2026:05:04 17:42:30")
        XCTAssertEqual(all[kCGImagePropertyProfileName] as? String, "Display P3")
        let info = ShotInfo(first.file)
        XCTAssertEqual(info.date, ISO8601DateFormatter().date(from: "2026-05-04T17:42:30+08:00"))
        XCTAssertEqual(try XCTUnwrap(info.location).coordinate.latitude, 25.0339, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(info.location).coordinate.longitude, 121.5645, accuracy: 0.001)

        // With a frame the picture grows and keeps every pixel of the photo.
        model.select(.layout)
        try await js("if (!document.getElementById('c-frame-on').checked) document.getElementById('c-frame-on').click()")
        let second = try await export()
        let framed = try XCTUnwrap(second.photos.first)
        XCTAssertGreaterThan(framed.height, 1600)
        XCTAssertEqual(framed.file.lastPathComponent, "IMG_1001_frame.jpg")
        let shot = XCTAttachment(contentsOfFile: framed.file)
        shot.name = "framed"
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testHEICBecomesJPEGWithItsDetails() async throws {
        let heic = try photo(.heic, name: "IMG_1002.HEIC")
        let taken = try PhotoIntake.adopt(heic)
        XCTAssertEqual(taken.type, .jpeg)
        XCTAssertEqual(taken.name, "IMG_1002.JPG")
        let all = try properties(taken.file)
        XCTAssertEqual((all[kCGImagePropertyExifDictionary] as? [CFString: Any])?[kCGImagePropertyExifDateTimeOriginal] as? String, "2026:05:04 17:42:30")
        XCTAssertNotNil(ShotInfo(taken.file).location)
        XCTAssertEqual(all[kCGImagePropertyProfileName] as? String, "Display P3")
    }

    func testWorkComesBackAfterThePageWasClosed() async throws {
        try await removeAll()
        model.add([try PhotoIntake.adopt(try photo(.jpeg, name: "IMG_1003.JPG")), try PhotoIntake.adopt(try photo(.jpeg, width: 1200, height: 1600, name: "IMG_1004.JPG"))])
        try await wait("both added") { self.model.photoCount == 2 }
        model.select(.layout)
        try await js("if (!document.getElementById('c-frame-on').checked) document.getElementById('c-frame-on').click()")
        try await Task.sleep(for: .seconds(2))

        model.web.webViewWebContentProcessDidTerminate(model.web.view)
        XCTAssertFalse(model.isReady)
        try await wait("page back") { self.model.isReady }
        try await wait("photos back") { self.model.photoCount == 2 }
        try await Task.sleep(for: .seconds(1))
        let framed = try await js("document.getElementById('tab-layout').click(); return document.getElementById('c-frame-on').checked") as? Bool
        XCTAssertEqual(framed, true, "the first photo has its frame again")
        try await removeAll()
        try await Task.sleep(for: .seconds(1.5))
        XCTAssertNil(Session.load(), "nothing is offered again once the photos are removed")
        XCTAssertEqual((try? FileManager.default.contentsOfDirectory(atPath: PhotoIntake.folder.path))?.count ?? 0, 0, "and their files are gone")
    }

    func testZoomRepairRuns() async throws {
        try await removeAll()
        model.add([try PhotoIntake.adopt(try photo(.jpeg, width: 640, height: 480, name: "IMG_1005.JPG"))])
        try await wait("photo added") { self.model.photoCount == 1 }
        model.select(.fix)
        try await js("[...document.querySelectorAll('#panel-fix button')].find(b => b.textContent.trim() === '極限望遠').click()")
        let job = try await export()
        XCTAssertEqual(job.failed, 0)
        XCTAssertEqual(job.photos.count, 1)
    }

    func testTheServerOnlyHandsOutItsOwnFiles() async throws {
        let codes = try await js("""
        const out = [];
        for (const p of ['vendor/pico.js', 'fonts/fonts.css', 'licenses.html', 'Info.plist', 'in/none', '../PhotoFrame']) out.push((await fetch(p)).status);
        return out.join(' ');
        """) as? String
        XCTAssertEqual(codes, "200 200 200 404 404 404")
    }
}
