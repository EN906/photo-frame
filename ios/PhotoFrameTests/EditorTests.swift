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
        // The files go away with the export sheet, so the tests get copies of their own.
        job.photos = try job.photos.map { photo in
            let folder = URL.temporaryDirectory.appending(path: "kept-" + job.id.uuidString + "-" + photo.id)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let copy = folder.appending(path: photo.file.lastPathComponent)
            try FileManager.default.copyItem(at: photo.file, to: copy)
            return FinishedPhoto(id: photo.id, file: copy, width: photo.width, height: photo.height, bytes: photo.bytes, kept: photo.kept)
        }
        model.job = nil
        return job
    }

    private func setFrame(_ on: Bool) async throws {
        model.select(.layout)
        try await js("const c = document.getElementById('c-frame-on'); if (c.checked !== \(on)) c.click();")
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
        try await setFrame(true)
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
        try await setFrame(true)
        try await Task.sleep(for: .seconds(2))

        model.web.webViewWebContentProcessDidTerminate(model.web.view)
        XCTAssertFalse(model.isReady)
        try await wait("page back") { self.model.isReady }
        try await wait("photos back") { !self.model.isRestoring && self.model.photoCount == 2 }
        let framed = try await js("document.getElementById('tab-layout').click(); return document.getElementById('c-frame-on').checked") as? Bool
        XCTAssertEqual(framed, true, "the first photo has its frame again")
        try await removeAll()
        try await wait("session emptied", 30) { Session.load() == nil }
        PhotoIntake.grace = 0
        defer { PhotoIntake.grace = 120 }
        model.select(.photo)
        model.select(.fix)
        try await wait("files gone", 10) { ((try? FileManager.default.contentsOfDirectory(atPath: PhotoIntake.folder.path))?.count ?? 0) == 0 }
    }

    func testSettingsComeBackAfterIOSClearedThem() async throws {
        func stored(_ json: String?) -> [String: String] { json.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: String] } ?? [:] }
        let toggle = "document.querySelector('#panel-out input[type=checkbox]').click()"
        model.select(.out)
        try await js(toggle)
        try await Task.sleep(for: .seconds(2))
        let page = stored(try await js("return JSON.stringify(localStorage)") as? String)
        XCTAssertFalse(page.isEmpty)
        XCTAssertEqual(stored(Settings.load()).filter { !$0.key.contains("tab") }, page.filter { !$0.key.contains("tab") }, "the app has a copy of the settings")

        try await js("localStorage.clear()")
        let fresh = WebEditor()
        _ = fresh.view
        var back: [String: String] = [:]
        for _ in 0..<80 where back.count < page.count - 1 {
            try await Task.sleep(for: .milliseconds(250))
            back = stored(try? await fresh.view.callAsyncJavaScript("return JSON.stringify(localStorage)", arguments: [:], in: nil, contentWorld: .page) as? String)
        }
        XCTAssertEqual(back.filter { !$0.key.contains("tab") }, page.filter { !$0.key.contains("tab") }, "a new page gets them back")
        try await js(toggle)
    }

    // MARK: HDR

    /// A gain map read back by the system, as it is stored: 0 leaves the picture as it is, 255 brightens it the most.
    private struct Boost {
        let kind: String, width: Int, height: Int, row: Int, values: Data

        func at(_ x: Double, _ y: Double) -> Int { Int(values[min(height - 1, Int(y * Double(height))) * row + min(width - 1, Int(x * Double(width)))]) }
    }

    private func boost(_ file: URL) throws -> Boost? {
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(file as CFURL, nil))
        var kinds = [("Apple", kCGImageAuxiliaryDataTypeHDRGainMap)]
        if #available(iOS 18, *) { kinds.insert(("ISO", kCGImageAuxiliaryDataTypeISOGainMap), at: 0) }
        for (name, type) in kinds {
            guard let info = CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, 0, type) as? [CFString: Any], let values = info[kCGImageAuxiliaryDataInfoData] as? Data,
                  let layout = info[kCGImageAuxiliaryDataInfoDataDescription] as? [CFString: Any] else { continue }
            print("gain map in", file.lastPathComponent, name, layout, "description:", info[kCGImageAuxiliaryDataInfoMetadata] ?? "-")
            return Boost(kind: name, width: layout[kCGImagePropertyWidth] as! Int, height: layout[kCGImagePropertyHeight] as! Int, row: layout[kCGImagePropertyBytesPerRow] as! Int, values: values)
        }
        return nil
    }

    /// How bright the picture itself is, 0…255, not turned, like the gain map.
    private func brightness(_ file: URL) throws -> (Double, Double) -> Int {
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(file as CFURL, nil))
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: false, kCGImageSourceThumbnailMaxPixelSize: 400]
        let image = try XCTUnwrap(CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary))
        let context = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let values = [UInt8](Data(bytes: context.data!, count: image.width * image.height)), width = image.width, height = image.height
        return { x, y in Int(values[min(height - 1, Int(y * Double(height))) * width + min(width - 1, Int(x * Double(width)))]) }
    }

    /// Every place where the picture is white has to be brightened, and no other.
    private func checkBoost(_ file: URL, _ kind: String, _ what: String) throws {
        let map = try XCTUnwrap(try boost(file), what + ": iOS finds no gain map"), light = try brightness(file)
        XCTAssertEqual(map.kind, kind, what)
        var wrong = 0, bright = 0, darkest = 255, lightest = 0
        for row in 0..<24 {
            for column in 0..<24 {
                let x = (Double(column) + 0.5) / 24, y = (Double(row) + 0.5) / 24, value = map.at(x, y)
                let isWhite = light(x, y) > 215
                bright += isWhite ? 1 : 0
                wrong += isWhite == (value > 128) ? 0 : 1
                if isWhite { darkest = min(darkest, value) } else { lightest = max(lightest, value) }
            }
        }
        print("HDR", what, map.kind, "\(map.width)x\(map.height)", "bright places:", bright, "wrong:", wrong, "gain in them from", darkest, "elsewhere up to", lightest)
        XCTAssertGreaterThan(bright, 20, what)
        XCTAssertEqual(wrong, 0, what)
    }

    /// From the HEIC to the JPEG the page gets, and from there to the finished file.
    private func followHDR(_ heic: URL, _ kind: String) async throws {
        try checkBoost(heic, kind, "HEIC")
        XCTAssertEqual(try properties(heic)[kCGImagePropertyOrientation] as? Int, 6)
        let taken = try PhotoIntake.adopt(heic)
        XCTAssertEqual(taken.type, .jpeg)
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(taken.file as CFURL, nil))
        XCTAssertNotNil(CGImageSourceCreateImageAtIndex(source, 0, nil), "the JPEG opens")
        XCTAssertNotNil(try boost(taken.file), "the JPEG made from the HEIC has the gain map")

        try await removeAll()
        model.add([taken])
        try await wait("photo added") { self.model.photoCount == 1 }
        // Without a frame, so the whole picture can be compared.
        try await setFrame(false)
        let job = try await export()
        let finished = try XCTUnwrap(job.photos.first)
        print("kept:", finished.kept)
        XCTAssertTrue(finished.kept.contains("HDR"))
        XCTAssertEqual([finished.width, finished.height], [1200, 1600])
        try checkBoost(finished.file, kind, "finished")

        try await setFrame(true)
        let second = try await export()
        let framed = try XCTUnwrap(second.photos.first)
        XCTAssertTrue(framed.kept.contains("HDR"))
        let map = try XCTUnwrap(try boost(framed.file))
        XCTAssertEqual(Double(map.width) / Double(map.height), Double(framed.width) / Double(framed.height), accuracy: 0.02, "the gain map covers the frame too")
        XCTAssertLessThan(map.at(0.5, 0.99), 20, "the frame stays as it is")
    }

    /// Turned by the camera, with one bright place away from the middle: any mix-up of sides shows.
    private let spot = CGRect(x: 200, y: 700, width: 500, height: 300)

    /// The ISO 21496-1 kind, made by the system itself.
    func testHDRSurvives() async throws {
        guard #available(iOS 26, *) else { throw XCTSkip("these pictures can only be made on iOS 26 and later") }
        let size = CGRect(x: 0, y: 0, width: 1600, height: 1200), p3 = CGColorSpace(name: CGColorSpace.displayP3)!
        let grey = CIImage(color: CIColor(red: 0.35, green: 0.4, blue: 0.5)).cropped(to: size)
        let details: [String: Any] = [
            kCGImagePropertyOrientation as String: 6,
            kCGImagePropertyExifDictionary as String: [kCGImagePropertyExifDateTimeOriginal as String: "2026:05:04 17:42:30"],
        ]
        let normal = CIImage(color: CIColor(red: 1, green: 1, blue: 1)).cropped(to: spot).composited(over: grey).settingProperties(details)
        let bright = CIImage(color: CIColor(red: 4, green: 4, blue: 4, colorSpace: CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)!)!)
            .cropped(to: spot).composited(over: grey).settingContentHeadroom(4)
        let heic = URL.temporaryDirectory.appending(path: "IMG_1006.HEIC")
        try CIContext().writeHEIFRepresentation(of: normal, to: heic, format: .RGBA8, colorSpace: p3, options: [.hdrImage: bright])
        try await followHDR(heic, "ISO")
    }

    /// Apple's own kind, as in photos from before iOS 18.
    func testOlderHDRSurvives() async throws {
        let width = 1600, height = 1200, space = CGColorSpace(name: CGColorSpace.displayP3)!
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(CGColor(colorSpace: space, components: [0.35, 0.4, 0.5, 1])!)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(CGColor(colorSpace: space, components: [1, 1, 1, 1])!)
        context.fill(spot)
        var gains = Data(count: width / 2 * height / 2)
        for row in 0..<height / 2 {
            for column in 0..<width / 2 where spot.contains(CGPoint(x: 2 * column, y: height - 1 - 2 * row)) { gains[row * width / 2 + column] = 255 }
        }
        let tags = CGImageMetadataCreateMutable()
        XCTAssertTrue(CGImageMetadataRegisterNamespaceForPrefix(tags, "http://ns.apple.com/HDRGainMap/1.0/" as CFString, "HDRGainMap" as CFString, nil))
        XCTAssertTrue(CGImageMetadataSetValueWithPath(tags, nil, "HDRGainMap:HDRGainMapVersion" as CFString, "65536" as CFString))
        let layout: [CFString: Any] = [kCGImagePropertyPixelFormat: 1278226488, kCGImagePropertyWidth: width / 2, kCGImagePropertyHeight: height / 2, kCGImagePropertyBytesPerRow: width / 2]
        let map: [CFString: Any] = [kCGImageAuxiliaryDataInfoData: gains, kCGImageAuxiliaryDataInfoDataDescription: layout, kCGImageAuxiliaryDataInfoMetadata: tags]
        let details: [CFString: Any] = [
            kCGImagePropertyOrientation: 6,
            kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2023:05:04 17:42:30"],
            kCGImagePropertyMakerAppleDictionary: ["33": 0.8, "48": 0.01],
        ]
        let heic = URL.temporaryDirectory.appending(path: "IMG_1007.HEIC")
        try? FileManager.default.removeItem(at: heic)
        let target = try XCTUnwrap(CGImageDestinationCreateWithURL(heic as CFURL, UTType.heic.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(target, context.makeImage()!, details as CFDictionary)
        CGImageDestinationAddAuxiliaryDataInfo(target, kCGImageAuxiliaryDataTypeHDRGainMap, map as CFDictionary)
        guard CGImageDestinationFinalize(target), try boost(heic) != nil else { throw XCTSkip("this simulator cannot make such a picture") }
        // How bright this kind may get is written in the camera's own notes.
        let taken = try PhotoIntake.adopt(heic)
        XCTAssertEqual((try properties(taken.file)[kCGImagePropertyMakerAppleDictionary] as? [String: Any])?["33"] as? Double ?? 0, 0.8, accuracy: 0.001)
        try await followHDR(heic, "Apple")
    }

    /// Photos in this folder on the Mac are tried as well. They stay out of the repo.
    func testRealPhotos() async throws {
        let folder = URL(filePath: "/tmp/photoframe-samples")
        let files = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []).filter { UTType(filenameExtension: $0.pathExtension)?.conforms(to: .image) == true }
        if files.isEmpty { throw XCTSkip("no photos in " + folder.path) }
        for file in files {
            let name = file.lastPathComponent, taken = try PhotoIntake.adopt(file)
            let original = try properties(file), jpeg = try properties(taken.file)
            for key in [kCGImagePropertyPixelWidth, kCGImagePropertyPixelHeight, kCGImagePropertyOrientation] { XCTAssertEqual(jpeg[key] as? Int, original[key] as? Int, name) }
            XCTAssertEqual(jpeg[kCGImagePropertyProfileName] as? String, original[kCGImagePropertyProfileName] as? String, name)
            let before = try boost(file)
            if let before {
                let after = try XCTUnwrap(try boost(taken.file), name + ": the JPEG has no gain map")
                XCTAssertEqual([after.kind, "\(after.width)", "\(after.height)"], [before.kind, "\(before.width)", "\(before.height)"], name)
                var off = 0.0, places = 0.0
                for y in stride(from: 0.01, to: 1, by: 0.02) {
                    for x in stride(from: 0.01, to: 1, by: 0.02) { off += abs(Double(before.at(x, y) - after.at(x, y))); places += 1 }
                }
                print("HDR", name, before.kind, "\(before.width)x\(before.height)", "values differ by", off / places, "on average")
                XCTAssertLessThan(off / places, 1.5, name)
            }
            try await removeAll()
            model.add([taken])
            try await wait("photo added") { self.model.photoCount == 1 }
            try await setFrame(false)
            let job = try await export()
            let finished = try XCTUnwrap(job.photos.first)
            let turned = (original[kCGImagePropertyOrientation] as? Int ?? 1) >= 5, width = original[kCGImagePropertyPixelWidth] as? Int ?? 0, height = original[kCGImagePropertyPixelHeight] as? Int ?? 0
            XCTAssertEqual([finished.width, finished.height], turned ? [height, width] : [width, height], name)
            XCTAssertEqual(finished.kept.contains("HDR"), before != nil, name)
            XCTAssertEqual(try boost(finished.file) != nil, before != nil, name)
        }
    }

    func testNumbers() async throws {
        let told = try await js(#"""
        const get = async (f) => { for (let i = 0; i < 20; i++) { try { return await (await fetch(f)).text(); } catch (e) { await new Promise((r) => setTimeout(r, 1500)); } } throw new Error('no ' + f); };
        const base = await get('vendor/bokeh.js?v=1');
        const H1 = 'texture(uH,P/uFrom).r', S1 = 'texture(uSpan,(vec2(q)+0.5)/uFrom).rg';
        const variants = {
          'as is': [],
          'lod in take': [[H1, 'textureLod(uH,P/uFrom,0.0).r']],
          'lod in fit': [[S1, 'textureLod(uSpan,(vec2(q)+0.5)/uFrom,0.0).rg']],
          'no light': [["A+=vec4(dec(s)*(1.0+uLight*h),1.0)*t;", "A+=vec4(dec(s),1.0)*t;"]],
          'no dec': [["A+=vec4(dec(s)*(1.0+uLight*h),1.0)*t;", "A+=vec4(s*(1.0+uLight*h),1.0)*t;"]],
          'flat take': [["if(max(r.x,r.y)>0.0){vec2 u=", "{vec2 u="], ["if(t>0.0){\\n'", "{\\n'"], [H1, 'textureLod(uH,P/uFrom,0.0).r']],
          'flat take and fit': [["if(max(r.x,r.y)>0.0){vec2 u=", "{vec2 u="], ["if(t>0.0){\\n'", "{\\n'"], [H1, 'textureLod(uH,P/uFrom,0.0).r'],
            ["a=vec4(0.0,0.0,0.0,0.5);b=vec4(r,0.5,0.0);if(r.x-r.y>=0.05){\\n'", "bool edge=r.x-r.y>=0.05;{\\n'"], [S1, 'textureLod(uSpan,(vec2(q)+0.5)/uFrom,0.0).rg'],
            ["a=vec4(n,P-dot(n,M+c0));\\n'", "a=edge?vec4(n,P-dot(n,M+c0)):vec4(0.0,0.0,0.0,0.5);\\n'"],
            ["b=vec4(G.xy,G.z/(G.z+G.w),smoothstep(0.08,0.16,G.x-G.y)*smoothstep(0.25,0.55,dot(n,Q)/max(V,0.01)));}}'", "b=edge?vec4(G.xy,G.z/(G.z+G.w),smoothstep(0.08,0.16,G.x-G.y)*smoothstep(0.25,0.55,dot(n,Q)/max(V,0.01))):vec4(r,0.5,0.0);}}'"]]
        };
        const W = 600, H = 800, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
        g.fillStyle = 'rgb(178,196,214)'; g.fillRect(0, 0, W, H);
        for (let x = 0, i = 0; x < W; x += 12, i++) { g.fillStyle = i % 2 ? 'rgb(120,136,150)' : 'rgb(205,214,222)'; g.fillRect(x, 0, 6, H); }
        const D = new Float32Array(60 * 80); for (let i = 0; i < D.length; i++) D[i] = i % 60 < 30 ? .1 : .9;
        const all = [];
        for (const [name, changes] of Object.entries(variants)) {
          let src = base; const out = { name }, at = performance.now();
          try {
            for (const [a, b] of [...changes, ['window.Bokeh = {', 'window.Bokeh2 = {'], ["    gl.drawArrays(gl.TRIANGLES, 0, 3);\n    gl.disable(gl.BLEND);\n", "    gl.drawArrays(gl.TRIANGLES, 0, 3);\n    gl.disable(gl.BLEND);\n    window.__pass(gl, key, list, w, h);\n"]]) {
              if (src.split(a).length !== 2) throw new Error('no ' + a); src = src.replace(a, b);
            }
            let taken = 0;
            window.__pass = (gl, key, list, w, h) => {
              if (key !== 'fit' && (key !== 'take' || taken++)) return;
              list.forEach((t, k) => {
                gl.readBuffer(gl.COLOR_ATTACHMENT0 + k); const px = new Float32Array(w * h * 4), m = [0, 0, 0, 0]; gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
                for (let i = 0; i < px.length; i++) m[i & 3] += px[i] / (w * h);
                out[key + k] = m.map((v) => +v.toPrecision(4));
                // The last number of each pixel in a small part of the picture, as it lies there.
                if (!changes.length && k === 0) { const rows = []; for (let y = 96; y < 104; y++) { const r = []; for (let x = Math.round(w * .42); x < Math.round(w * .42) + 32; x++) r.push(+px[4 * (y * w + x) + 3].toFixed(2)); rows.push(r.join(' ')); } out[key + 'Part'] = rows; const near = []; for (let y = 96; y < 104; y++) { const r = []; for (let x = 8; x < 40; x++) r.push(+px[4 * (y * w + x) + 3].toFixed(2)); near.push(r.join(' ')); } out[key + 'Left'] = near; }
              });
              gl.readBuffer(gl.COLOR_ATTACHMENT0);
            };
            new Function(src)();
            const px = g.getImageData(0, 0, W, H);
            Bokeh2.apply(px.data, W, H, { w: 60, h: 80, data: D }, { focus: .9, lo: .8, hi: 1.2, f: 1.4, light: .25, blades: 0, near: true, scale: 1, key: '' });
            let n = 0, v = 0; for (let y = 100; y < 700; y++) for (let x = 40; x < 200; x++) { v += Math.abs(px.data[4 * (y * W + x)] - px.data[4 * (y * W + x + 1)]); n++; }
            out.rough = +(v / n).toFixed(3);
          } catch (e) { out.error = String(e && e.message || e); }
          out.ms = Math.round(performance.now() - at); all.push(out); await new Promise((r) => setTimeout(r, 1200));
        }
        const dbg = document.createElement('canvas').getContext('webgl2'), info = dbg && dbg.getExtension('WEBGL_debug_renderer_info');
        all.push({ gpu: info ? dbg.getParameter(info.UNMASKED_RENDERER_WEBGL) : '-', ext: dbg ? dbg.getSupportedExtensions().filter((x) => /float|linear/.test(x)) : [] });
        return JSON.stringify(all);
        """#) as? String
        print("NUMBERS", told ?? "-")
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

    // MARK: Lens blur

    /// A drawn room: a striped wall at the back, a floor that comes towards the viewer and a box with a fine pattern in front.
    /// Its details say that the camera had focused on the wall, as it does when something in front has gaps.
    private func room(name: String) throws -> URL {
        let width = 1200, height = 1600, horizon = 672.0, space = CGColorSpace(name: CGColorSpace.sRGB)!
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.translateBy(x: 0, y: CGFloat(height))
        context.scaleBy(x: 1, y: -1)
        func color(_ red: Double, _ green: Double, _ blue: Double) { context.setFillColor(CGColor(colorSpace: space, components: [red / 255, green / 255, blue / 255, 1])!) }
        func shape(_ corners: [(Double, Double)]) { context.addLines(between: corners.map { CGPoint(x: $0.0, y: $0.1) }); context.fillPath() }
        color(178, 196, 214)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        for (index, x) in stride(from: 0, to: width, by: 12).enumerated() {
            if index % 2 == 0 { color(205, 214, 222) } else { color(120, 136, 150) }
            context.fill(CGRect(x: x, y: 0, width: 6, height: Int(horizon)))
        }
        let rows = (0...14).map { horizon + (Double(height) - horizon) * pow(Double($0) / 14, 2) }
        func side(_ column: Int, _ y: Double) -> Double { 600 + Double(column) * 420 * (y - horizon + 30) / (Double(height) - horizon) }
        for row in 0..<14 {
            for column in -12..<12 {
                if (row + column) % 2 == 0 { color(92, 64, 44) } else { color(196, 150, 96) }
                shape([(side(column, rows[row]), rows[row]), (side(column + 1, rows[row]), rows[row]), (side(column + 1, rows[row + 1]), rows[row + 1]), (side(column, rows[row + 1]), rows[row + 1])])
            }
        }
        color(40, 28, 20)
        context.fillEllipse(in: CGRect(x: 300, y: 1326, width: 654, height: 110))
        color(188, 40, 36)
        context.fill(CGRect(x: 360, y: 576, width: 504, height: 800))
        color(236, 226, 210)
        for y in stride(from: 576, to: 1376, by: 12) {
            for x in stride(from: 360, to: 864, by: 12) where (x + y) / 12 % 2 == 1 { context.fill(CGRect(x: x, y: y, width: 12, height: min(12, 1376 - y))) }
        }
        color(110, 22, 20)
        shape([(864, 576), (934, 526), (934, 1306), (864, 1376)])
        color(226, 90, 80)
        shape([(360, 576), (430, 526), (934, 526), (864, 576)])
        let file = URL.temporaryDirectory.appending(path: name)
        try? FileManager.default.removeItem(at: file)
        let target = try XCTUnwrap(CGImageDestinationCreateWithURL(file as CFURL, UTType.jpeg.identifier as CFString, 1, nil))
        let details: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: 0.95,
            kCGImagePropertyExifDictionary: [kCGImagePropertyExifSubjectArea: [180, 250, 200, 200]] as [CFString: Any],
        ]
        CGImageDestinationAddImage(target, context.makeImage()!, details as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(target))
        return file
    }

    /// How much neighbouring pixels differ in one part of a picture.
    private func detail(_ file: URL, _ part: CGRect) throws -> Double {
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(file as CFURL, nil)), image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        let crop = try XCTUnwrap(image.cropping(to: part)), width = crop.width, height = crop.height
        let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
        context.draw(crop, in: CGRect(x: 0, y: 0, width: width, height: height))
        let values = [UInt8](Data(bytes: context.data!, count: width * height))
        var sum = 0
        for row in 0..<height { for column in 1..<width { sum += abs(Int(values[row * width + column]) - Int(values[row * width + column - 1])) } }
        return Double(sum) / Double(height * (width - 1))
    }

    func testLensBlurSoftensTheBackgroundOnly() async throws {
        try await removeAll()
        let original = try room(name: "IMG_1008.JPG"), wall = CGRect(x: 60, y: 100, width: 240, height: 300), box = CGRect(x: 420, y: 700, width: 400, height: 500)
        let before = (try detail(original, wall), try detail(original, box))
        XCTAssertNotNil((try properties(original)[kCGImagePropertyExifDictionary] as? [CFString: Any])?[kCGImagePropertyExifSubjectArea], "the photo says where the camera focused")
        model.add([try PhotoIntake.adopt(original)])
        try await wait("photo added") { self.model.photoCount == 1 }
        try await setFrame(false)
        model.select(.dof)
        let available = try await js("return DepthNet.available() && Bokeh.available() ? '' : DepthNet.error() + ' ' + Bokeh.error()") as? String
        XCTAssertEqual(available, "", "the graphics chip can do it")
        try await js("window.__told = []; for (const k of ['error', 'warn']) { const f = console[k]; console[k] = function () { __told.push([...arguments].map(String).join(' ')); f.apply(console, arguments); }; }")
        let start = Date.now
        try await js("document.getElementById('c-dof-on').click(); await new Promise(r => setTimeout(r, 300));")
        var note = "…"
        while !note.isEmpty, start.timeIntervalSinceNow > -400 {
            try await Task.sleep(for: .milliseconds(100))
            note = try await js("return document.getElementById('dofStatus').textContent") as? String ?? ""
        }
        print("LENS BLUR depth took", String(format: "%.1f s", -start.timeIntervalSinceNow))
        XCTAssertEqual(note, "", "the depth is worked out")
        let blur = try await js("const r = document.getElementById('c-dof-f'); r.value = 2; r.dispatchEvent(new Event('input', { bubbles: true })); const t = performance.now(), a = Bokeh.apply; window.__ms = []; Bokeh.apply = function () { const t = performance.now(); a.apply(this, arguments); __ms.push(Math.round(performance.now() - t)); }; await new Promise(r => setTimeout(r, 2500)); return document.querySelector('#c-dof-f').getAttribute('aria-valuetext') + ' preview ' + __ms.join() + ' ms'") as? String
        let job = try await export()
        print("LENS BLUR", blur ?? "-", "all runs", try await js("return __ms.join() + ' ms ' + __told.join(' | ')") ?? "-")
        let finished = try XCTUnwrap(job.photos.first)
        XCTAssertEqual([finished.width, finished.height], [1200, 1600])
        let after = (try detail(finished.file, wall), try detail(finished.file, box))
        print("LENS BLUR wall", before.0, "->", after.0, "box", before.1, "->", after.1)
        XCTAssertLessThan(after.0, before.0 * 0.35, "the wall behind is soft")
        XCTAssertGreaterThan(after.1, before.1 * 0.9, "the box in front stays sharp")
        let shot = XCTAttachment(contentsOfFile: finished.file)
        shot.name = "lens-blur"
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testTheServerOnlyHandsOutItsOwnFiles() async throws {
        let codes = try await js("""
        const out = [];
        for (const p of ['vendor/pico.js', 'vendor/depth-s.bin?v=1', 'fonts/fonts.css', 'licenses.html', 'Info.plist', 'in/none', '../PhotoFrame']) out.push((await fetch(p)).status);
        return out.join(' ');
        """) as? String
        XCTAssertEqual(codes, "200 200 200 200 404 404 404")
    }
}
