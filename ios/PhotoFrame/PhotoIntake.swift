import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A photo the editor page can load from the app, at in/<id>.
struct IncomingPhoto: Identifiable, Sendable {
    let id: String
    let name: String
    let type: UTType

    var address: String { "in/" + id }
    var file: URL { PhotoIntake.folder.appending(path: id) }

    /// The form the page's addIncoming() takes.
    var message: [String: Any] {
        ["url": address, "name": name, "type": type.preferredMIMEType ?? "image/jpeg", "time": Date.now.timeIntervalSince1970 * 1000]
    }
}

/// Copies chosen photos to where the page can read them. Formats the page cannot read in full become JPEG.
enum PhotoIntake {
    enum Problem: Error { case unreadable }

    static let folder = Session.folder.appending(path: "photos", directoryHint: .isDirectory)

    /// Everything else (HEIC, RAW, TIFF …) is converted.
    private static let kept: Set<String> = [UTType.jpeg, .png, .webP, .gif, .svg].reduce(into: ["public.avif"]) { $0.insert($1.identifier) }

    static func adopt(_ source: URL, name: String? = nil) throws -> IncomingPhoto {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let label = name ?? source.lastPathComponent
        let image = CGImageSourceCreateWithURL(source as CFURL, nil)
        // What the file holds counts more than what it is called.
        let found = image.flatMap(CGImageSourceGetType).flatMap { UTType($0 as String) }
        guard let type = found ?? UTType(filenameExtension: source.pathExtension) else { throw Problem.unreadable }
        if kept.contains(type.identifier) {
            let photo = IncomingPhoto(id: UUID().uuidString, name: label, type: type)
            try FileManager.default.copyItem(at: source, to: photo.file)
            return photo
        }
        guard let image else { throw Problem.unreadable }
        let photo = IncomingPhoto(id: UUID().uuidString, name: (label as NSString).deletingPathExtension + ".JPG", type: .jpeg)
        try writeJPEG(from: image, to: photo.file)
        return photo
    }

    /// The date, camera, location, colour profile and HDR gain map stay in the JPEG.
    static func writeJPEG(from source: CGImageSource, to file: URL) throws {
        guard CGImageSourceGetCount(source) > 0,
              let target = CGImageDestinationCreateWithURL(file as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw Problem.unreadable }
        let options: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: 0.97,
            kCGImageDestinationPreserveGainMap: true,
        ]
        CGImageDestinationAddImageFromSource(target, source, CGImageSourceGetPrimaryImageIndex(source), options as CFDictionary)
        guard CGImageDestinationFinalize(target) else { throw Problem.unreadable }
    }

    /// Lets go of photos that are no longer open in the editor.
    static func keepOnly(_ addresses: Set<String>) {
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        for file in files where !addresses.contains("in/" + file.lastPathComponent) {
            try? FileManager.default.removeItem(at: file)
        }
    }
}
