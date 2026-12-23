import CoreLocation
import ImageIO
import Photos

/// Adds finished pictures to the photo library, sorted by when and where they were taken.
enum PhotoSaver {
    enum Problem: Error { case notAllowed }

    static func save(_ files: [URL]) async throws {
        let access = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard access == .authorized || access == .limited else { throw Problem.notAllowed }
        try await PHPhotoLibrary.shared().performChanges {
            for file in files {
                let request = PHAssetCreationRequest.forAsset()
                let info = ShotInfo(file)
                if let date = info.date { request.creationDate = date }
                request.location = info.location
                let options = PHAssetResourceCreationOptions()
                options.originalFilename = file.lastPathComponent
                // The file goes in as it is, so its camera details and HDR stay untouched.
                request.addResource(with: .photo, fileURL: file, options: options)
            }
        }
    }
}

/// When and where a picture was taken, read from the file.
struct ShotInfo {
    var date: Date?
    var location: CLLocation?

    init(_ file: URL) {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
              let all = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        else { return }
        if let exif = all[kCGImagePropertyExifDictionary] as? [CFString: Any], let taken = exif[kCGImagePropertyExifDateTimeOriginal] as? String {
            let format = DateFormatter()
            format.locale = Locale(identifier: "en_US_POSIX")
            if let offset = exif[kCGImagePropertyExifOffsetTimeOriginal] as? String, !offset.isEmpty {
                format.dateFormat = "yyyy:MM:dd HH:mm:ssxxxxx"
                date = format.date(from: taken + offset)
            }
            if date == nil {
                format.dateFormat = "yyyy:MM:dd HH:mm:ss"
                date = format.date(from: taken)
            }
        }
        if let gps = all[kCGImagePropertyGPSDictionary] as? [CFString: Any],
           let latitude = gps[kCGImagePropertyGPSLatitude] as? Double, let longitude = gps[kCGImagePropertyGPSLongitude] as? Double {
            let south = gps[kCGImagePropertyGPSLatitudeRef] as? String == "S", west = gps[kCGImagePropertyGPSLongitudeRef] as? String == "W"
            location = CLLocation(latitude: south ? -latitude : latitude, longitude: west ? -longitude : longitude)
        }
    }
}
