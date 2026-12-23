import CoreVideo
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// What makes the highlights of an HDR photo brighter on a screen that can show them: a small second picture beside the
/// photo. Taken from a HEIC file and put behind the JPEG made from it, where cameras put it in their own JPEGs.
struct GainMap {
    /// The small picture as JPEG, with its description in it.
    private let picture: Data
    private let isISO: Bool

    private static let isoName = Data("urn:iso:std:iso:ts:21496:-1\0".utf8)

    init?(of source: CGImageSource, file: URL) {
        let index = CGImageSourceGetPrimaryImageIndex(source)
        // The ISO 21496-1 description comes from the file itself. There it starts with a version byte that JPEG leaves out.
        if #available(iOS 18, *), let item = HEIF.item("tmap", of: file), item.first == 0, item.count >= 62,
           let map = Self.jpeg(CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, index, kCGImageAuxiliaryDataTypeISOGainMap)) {
            guard let picture = JPEG.insert([JPEG.segment(0xE2, Self.isoName + item.dropFirst()), JPEG.pictureCount(2)], into: map) else { return nil }
            self.picture = picture
            isISO = true
        } else if let info = CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, index, kCGImageAuxiliaryDataTypeHDRGainMap), let map = Self.jpeg(info) {
            guard let picture = JPEG.insert([JPEG.segment(0xE1, Data("http://ns.adobe.com/xap/1.0/\0".utf8) + Self.appleDescription(info)), JPEG.pictureCount(2)], into: map) else { return nil }
            self.picture = picture
            isISO = false
        } else {
            return nil
        }
    }

    /// Puts the gain map behind the photo and notes in the photo where it is.
    func add(to file: URL) throws {
        let photo = try Data(contentsOf: file)
        let mark = isISO ? [JPEG.segment(0xE2, Self.isoName + Data(count: 4))] : []
        guard let marked = JPEG.insert(mark, into: photo), let start = JPEG.endOfDetails(marked) else { throw PhotoIntake.Problem.unreadable }
        let length = JPEG.pictureList(sizes: [0, 0], places: [0, 0]).count
        // Places count from the list's own header, 8 bytes into it.
        let list = JPEG.pictureList(sizes: [marked.count + length, picture.count], places: [0, marked.count + length - (start + 8)])
        guard let whole = JPEG.insert([list], into: marked) else { throw PhotoIntake.Problem.unreadable }
        try (whole + picture).write(to: file, options: .atomic)
    }

    /// Only gain maps with one value per pixel, as phones make them.
    private static func jpeg(_ info: CFDictionary?) -> Data? {
        guard let info = info as? [CFString: Any], let pixels = info[kCGImageAuxiliaryDataInfoData] as? Data,
              let layout = info[kCGImageAuxiliaryDataInfoDataDescription] as? [CFString: Any],
              (layout[kCGImagePropertyPixelFormat] as? NSNumber)?.uint32Value == kCVPixelFormatType_OneComponent8,
              let width = layout[kCGImagePropertyWidth] as? Int, let height = layout[kCGImagePropertyHeight] as? Int,
              let row = layout[kCGImagePropertyBytesPerRow] as? Int, width > 0, height > 0, row >= width, pixels.count >= row * (height - 1) + width,
              let provider = CGDataProvider(data: pixels as CFData),
              let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: row, space: CGColorSpaceCreateDeviceGray(),
                                  bitmapInfo: [], provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
        else { return nil }
        let data = NSMutableData()
        guard let target = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: 0.95] as CFDictionary)
        return CGImageDestinationFinalize(target) ? data as Data : nil
    }

    private static func appleDescription(_ info: CFDictionary) -> Data {
        var version = "65536", headroom = ""
        if let metadata = (info as? [CFString: Any])?[kCGImageAuxiliaryDataInfoMetadata], CFGetTypeID(metadata as CFTypeRef) == CGImageMetadataGetTypeID() {
            let tags = metadata as! CGImageMetadata
            version = CGImageMetadataCopyStringValueWithPath(tags, nil, "HDRGainMap:HDRGainMapVersion" as CFString) as String? ?? version
            if let value = CGImageMetadataCopyStringValueWithPath(tags, nil, "HDRGainMap:HDRGainMapHeadroom" as CFString) as String? {
                headroom = "<HDRGainMap:HDRGainMapHeadroom>\(value)</HDRGainMap:HDRGainMapHeadroom>"
            }
        }
        return Data("""
        <x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" \
        xmlns:apdi="http://ns.apple.com/pixeldatainfo/1.0/" xmlns:HDRGainMap="http://ns.apple.com/HDRGainMap/1.0/">\
        <apdi:NativeFormat>1278226488</apdi:NativeFormat><apdi:AuxiliaryImageType>urn:com:apple:photo:2020:aux:hdrgainmap</apdi:AuxiliaryImageType>\
        <apdi:StoredFormat>1278226488</apdi:StoredFormat><HDRGainMap:HDRGainMapVersion>\(version)</HDRGainMap:HDRGainMapVersion>\(headroom)\
        </rdf:Description></rdf:RDF></x:xmpmeta>
        """.utf8)
    }
}

/// The parts of a JPEG that say what is in it.
private enum JPEG {
    static func segment(_ marker: UInt8, _ body: Data) -> Data { Data([0xFF, marker]) + numbers((body.count + 2, 2)) + body }

    /// Each number with the count of bytes it takes.
    static func numbers(_ list: (value: Int, size: Int)...) -> Data {
        Data(list.flatMap { item in (0..<item.size).reversed().map { UInt8(truncatingIfNeeded: item.value >> (8 * $0)) } })
    }

    /// Where the description ends and the picture itself begins.
    static func endOfDetails(_ jpeg: Data) -> Int? {
        guard jpeg.starts(with: [0xFF, 0xD8]) else { return nil }
        var place = 2
        while place + 4 <= jpeg.count, jpeg[place] == 0xFF, 0xE0...0xEF ~= jpeg[place + 1] || jpeg[place + 1] == 0xFE {
            place += 2 + Int(jpeg[place + 2]) << 8 + Int(jpeg[place + 3])
        }
        return place < jpeg.count ? place : nil
    }

    static func insert(_ segments: [Data], into jpeg: Data) -> Data? {
        guard let place = endOfDetails(jpeg), segments.allSatisfy({ $0.count <= 65537 }) else { return nil }
        return jpeg[..<place] + segments.reduce(Data(), +) + jpeg[place...]
    }

    /// MPF, the list of the pictures in a file.
    static func pictureList(sizes: [Int], places: [Int]) -> Data {
        var list = Data("MPF\0MM\0*".utf8) + numbers((8, 4), (3, 2))
        list += numbers((0xB000, 2), (7, 2), (4, 4)) + Data("0100".utf8)
        list += numbers((0xB001, 2), (4, 2), (1, 4), (sizes.count, 4))
        list += numbers((0xB002, 2), (7, 2), (16 * sizes.count, 4), (50, 4), (0, 4))
        for (index, size) in sizes.enumerated() { list += numbers((index == 0 ? 0x030000 : 0, 4), (size, 4), (places[index], 4), (0, 4)) }
        return segment(0xE2, list)
    }

    /// The short form that the second picture carries.
    static func pictureCount(_ count: Int) -> Data {
        var list = Data("MPF\0MM\0*".utf8) + numbers((8, 4), (2, 2))
        list += numbers((0xB000, 2), (7, 2), (4, 4)) + Data("0100".utf8)
        list += numbers((0xB001, 2), (4, 2), (1, 4), (count, 4), (0, 4))
        return segment(0xE2, list)
    }
}

/// Finds an item in a HEIC file, which ImageIO does not hand out as it is.
private struct HEIF {
    private let data: Data

    static func item(_ type: String, of file: URL) -> Data? {
        guard let data = try? Data(contentsOf: file, options: .mappedIfSafe) else { return nil }
        return HEIF(data: data).item(type)
    }

    private func number(_ place: Int, _ size: Int) -> Int? {
        guard place >= 0, 0...7 ~= size, place <= data.count - size else { return nil }
        return data[place..<place + size].reduce(0) { $0 << 8 | Int($1) }
    }

    private func type(_ place: Int) -> String? {
        guard place >= 0, place <= data.count - 4 else { return nil }
        return String(decoding: data[place..<place + 4], as: UTF8.self)
    }

    /// The content of every box of this type directly inside `range`.
    private func boxes(_ name: String, in range: Range<Int>) -> [Range<Int>] {
        var found: [Range<Int>] = [], place = range.lowerBound
        while place + 8 <= range.upperBound, var size = number(place, 4) {
            var header = 8
            if size == 1 { size = number(place + 9, 7) ?? 0; header = 16 }
            if size == 0 { size = range.upperBound - place }
            guard size >= header, size <= range.upperBound - place else { break }
            if type(place + 4) == name { found.append(place + header..<place + size) }
            place += size
        }
        return found
    }

    private func item(_ name: String) -> Data? {
        guard let meta = boxes("meta", in: 0..<data.count).first, meta.count > 4 else { return nil }
        let inside = meta.lowerBound + 4..<meta.upperBound
        guard let list = boxes("iinf", in: inside).first, let listVersion = number(list.lowerBound, 1), list.count > 8 else { return nil }
        for entry in boxes("infe", in: list.lowerBound + (listVersion == 0 ? 6 : 8)..<list.upperBound) {
            guard let version = number(entry.lowerBound, 1), version >= 2 else { continue }
            let size = version == 2 ? 2 : 4
            if type(entry.lowerBound + 4 + size + 2) == name, let id = number(entry.lowerBound + 4, size) { return content(of: id, in: inside) }
        }
        return nil
    }

    private func content(of wanted: Int, in meta: Range<Int>) -> Data? {
        guard let box = boxes("iloc", in: meta).first, let version = number(box.lowerBound, 1), let sizes = number(box.lowerBound + 4, 2) else { return nil }
        var place = box.lowerBound + 6
        func next(_ size: Int) -> Int? {
            // Eight-byte places are written with a leading 0.
            defer { place += size }
            return size == 8 ? number(place + 1, 7) : number(place, size)
        }
        guard let count = next(version < 2 ? 2 : 4) else { return nil }
        for _ in 0..<count {
            guard let id = next(version < 2 ? 2 : 4), let method = version == 0 ? 0 : next(2), next(2) != nil,
                  let base = next(sizes >> 4 & 15), let parts = next(2) else { return nil }
            var content = Data()
            for _ in 0..<parts {
                guard version == 0 || next(sizes & 15) != nil, let offset = next(sizes >> 12), let length = next(sizes >> 8 & 15) else { return nil }
                guard id == wanted else { continue }
                // Small items may lie in a box of their own beside the list.
                let origin = method & 15 == 0 ? 0 : boxes("idat", in: meta).first?.lowerBound
                guard let start = origin.map({ $0 + base + offset }), length > 0, start >= 0, start <= data.count - length else { return nil }
                content += data[start..<start + length]
            }
            if id == wanted { return content }
        }
        return nil
    }
}
