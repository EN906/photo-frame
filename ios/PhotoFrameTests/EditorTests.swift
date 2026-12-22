import CoreImage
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
        let end = Date.now.addingTimeInterval(60)
        while model.photoCount > 0, Date.now < end {
            try await js("document.getElementById('tab-photo').click(); document.querySelector('#panel-photo .card-h button')?.click()")
            try await Task.sleep(for: .milliseconds(400))
        }
        XCTAssertEqual(model.photoCount, 0)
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
        let gl = try await js("return !!document.createElement('canvas').getContext('webgl2')") as? Bool
        XCTAssertEqual(gl, true)
    }

    /// Older systems have no wide-colour canvas everywhere; the page then works in sRGB.
    private func hasP3() async throws -> Bool {
        try await js("try { return document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' }).getContextAttributes().colorSpace === 'display-p3'; } catch (e) { return false; }") as? Bool ?? false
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
        let p3 = try await hasP3()
        print("wide colour:", p3)
        if #available(iOS 26, *) { XCTAssertTrue(p3) }
        XCTAssertEqual(all[kCGImagePropertyProfileName] as? String, p3 ? "Display P3" : "sRGB IEC61966-2.1")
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
        var framed = false
        for _ in 0..<40 where !framed {
            framed = try await js("document.getElementById('tab-layout').click(); return document.getElementById('c-frame-on').checked") as? Bool ?? false
            try await Task.sleep(for: .milliseconds(250))
        }
        XCTAssertTrue(framed, "the first photo has its frame again")
        try await removeAll()
        try await wait("session emptied", 30) { Session.load() == nil }
        PhotoIntake.grace = 0
        defer { PhotoIntake.grace = 120 }
        model.select(.photo)
        model.select(.fix)
        try await wait("files gone", 10) { ((try? FileManager.default.contentsOfDirectory(atPath: PhotoIntake.folder.path))?.count ?? 0) == 0 }
    }

    private func gainMaps(_ file: URL) throws -> [String] {
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(file as CFURL, nil))
        var kinds = [("Apple", kCGImageAuxiliaryDataTypeHDRGainMap)]
        if #available(iOS 18, *) { kinds.append(("ISO", kCGImageAuxiliaryDataTypeISOGainMap)) }
        return kinds.filter { CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, 0, $0.1) != nil }.map(\.0)
    }

    /// The highlights keep their extra brightness: from HEIC to the JPEG the page gets, and from there to the finished file.
    func testHDRSurvives() async throws {
        guard #available(iOS 26, *) else { throw XCTSkip("these pictures can only be made on iOS 26 and later") }
        let size = CGRect(x: 0, y: 0, width: 1600, height: 1200), spot = CGRect(x: 500, y: 400, width: 600, height: 400)
        let grey = CIImage(color: CIColor(red: 0.35, green: 0.4, blue: 0.5)).cropped(to: size)
        let details: [String: Any] = [kCGImagePropertyExifDictionary as String: [kCGImagePropertyExifDateTimeOriginal as String: "2026:05:04 17:42:30"]]
        let normal = CIImage(color: CIColor(red: 1, green: 1, blue: 1)).cropped(to: spot).composited(over: grey).settingProperties(details)
        let bright = CIImage(color: CIColor(red: 4, green: 4, blue: 4, colorSpace: CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)!)!)
            .cropped(to: spot).composited(over: grey).settingContentHeadroom(4)
        let p3 = CGColorSpace(name: CGColorSpace.displayP3)!, context = CIContext()

        let heic = URL.temporaryDirectory.appending(path: "IMG_1006.HEIC"), jpeg = URL.temporaryDirectory.appending(path: "IMG_1007.JPG")
        try context.writeHEIFRepresentation(of: normal, to: heic, format: .RGBA8, colorSpace: p3, options: [.hdrImage: bright])
        try? context.writeJPEGRepresentation(of: normal, to: jpeg, colorSpace: p3, options: [.hdrImage: bright])
        let writes = (heic: try gainMaps(heic), jpeg: (try? gainMaps(jpeg)) ?? [])
        print("gain maps written here: HEIC", writes.heic, "JPEG", writes.jpeg)
        print("headroom read back:", CIImage(contentsOf: heic, options: [.expandToHDR: true])?.contentHeadroom ?? -1)

        tryWays(heic, jpeg, bright)
        let taken = try PhotoIntake.adopt(heic)
        print("gain maps after HEIC became JPEG:", try gainMaps(taken.file))
        if writes.jpeg.isEmpty { throw XCTSkip("this simulator cannot write a JPEG with HDR") }
        XCTAssertFalse(try gainMaps(taken.file).isEmpty, "the JPEG made from the HEIC keeps the HDR gain map")

        try await removeAll()
        model.add([try PhotoIntake.adopt(jpeg)])
        try await wait("photo added") { self.model.photoCount == 1 }
        let job = try await export()
        let finished = try XCTUnwrap(job.photos.first)
        print("kept:", finished.kept, "gain maps in the finished file:", try gainMaps(finished.file))
        describe("finished", finished.file)
        XCTAssertTrue(finished.kept.contains("HDR"))
        XCTAssertFalse(try gainMaps(finished.file).isEmpty, "iOS finds the gain map in the finished file")
    }

    @available(iOS 26, *)
    private func describe(_ name: String, _ file: URL) {
        let source = CGImageSourceCreateWithURL(file as CFURL, nil)!
        print("WAY properties", name, CGImageSourceCopyPropertiesAtIndex(source, 0, nil) ?? [:] as CFDictionary)
        if let info = CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, 0, kCGImageAuxiliaryDataTypeISOGainMap) as? [CFString: Any] {
            print("WAY aux", name, info[kCGImageAuxiliaryDataInfoDataDescription] ?? "-")
            if let meta = info[kCGImageAuxiliaryDataInfoMetadata], let xmp = CGImageMetadataCreateXMPData(meta as! CGImageMetadata, nil) { print("WAY meta", name, String(decoding: xmp as Data, as: UTF8.self)) }
        }
        for request in [kCGImageSourceDecodeToHDR, kCGImageSourceDecodeToSDR] {
            let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceDecodeRequest: request] as CFDictionary)
            print("WAY decode", name, request, image.map { "\($0.width)x\($0.height) \($0.bitsPerComponent) bit \($0.colorSpace?.name as String? ?? "-") headroom \($0.contentHeadroom)" } ?? "nil")
        }
    }

    @available(iOS 26, *)
    private func tryWays(_ heic: URL, _ jpeg: URL, _ bright: CIImage) {
        let p3 = CGColorSpace(name: CGColorSpace.displayP3)!, context = CIContext()
        func out(_ n: String) -> URL { URL.temporaryDirectory.appending(path: "way-\(n).jpg") }
        func report(_ n: String, _ ok: Bool) { print("WAY", n, ok, (try? gainMaps(out(n))) ?? [], "headroom", CIImage(contentsOf: out(n), options: [.expandToHDR: true])?.contentHeadroom ?? -1) }
        print("WAY source headroom", bright.contentHeadroom, "jpeg", CIImage(contentsOf: jpeg, options: [.expandToHDR: true])?.contentHeadroom ?? -1)
        describe("heic", heic)
        describe("jpeg", jpeg)
        let source = CGImageSourceCreateWithURL(heic as CFURL, nil)!
        // 1: the gain map as auxiliary data beside the decoded picture
        if let target = CGImageDestinationCreateWithURL(out("aux") as CFURL, UTType.jpeg.identifier as CFString, 1, nil), let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
           let info = CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, 0, kCGImageAuxiliaryDataTypeISOGainMap) {
            CGImageDestinationAddImage(target, image, CGImageSourceCopyPropertiesAtIndex(source, 0, nil))
            CGImageDestinationAddAuxiliaryDataInfo(target, kCGImageAuxiliaryDataTypeISOGainMap, info)
            report("aux", CGImageDestinationFinalize(target))
        }
        // 2: Core Image with the HDR version decoded by ImageIO
        if let hdr = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceDecodeRequest: kCGImageSourceDecodeToHDR] as CFDictionary), let normal = CIImage(contentsOf: heic) {
            let ok = (try? context.writeJPEGRepresentation(of: normal, to: out("ci"), colorSpace: p3, options: [.hdrImage: CIImage(cgImage: hdr)])) != nil
            report("ci", ok)
        }
        // 3: ImageIO makes the gain map itself from the HDR version
        if let target = CGImageDestinationCreateWithURL(out("encode") as CFURL, UTType.jpeg.identifier as CFString, 1, nil),
           let hdr = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceDecodeRequest: kCGImageSourceDecodeToHDR] as CFDictionary) {
            CGImageDestinationAddImage(target, hdr, [kCGImageDestinationEncodeRequest: kCGImageDestinationEncodeToISOGainmap] as CFDictionary)
            report("encode", CGImageDestinationFinalize(target))
        }
        // 4: the same, straight from the file
        if let target = CGImageDestinationCreateWithURL(out("request") as CFURL, UTType.jpeg.identifier as CFString, 1, nil) {
            CGImageDestinationAddImageFromSource(target, source, 0, [kCGImageDestinationEncodeRequest: kCGImageDestinationEncodeToISOGainmap] as CFDictionary)
            report("request", CGImageDestinationFinalize(target))
        }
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
