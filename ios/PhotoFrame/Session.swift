import Foundation

/// The photos being worked on and their adjustments, kept on the device so the editor can pick up where it was:
/// after iOS has closed the page to free memory, or the next time the app is opened.
enum Session {
    static let folder: URL = {
        var url = URL.applicationSupportDirectory.appending(path: "Session", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        return url
    }()

    private static let file = folder.appending(path: "session.json")

    /// What the page sent last: { photos: [{ url, name, type, s, ov, fix }], current }.
    static func save(_ json: String) {
        try? Data(json.utf8).write(to: file, options: .atomic)
    }

    static func load() -> [String: Any]? {
        guard let data = try? Data(contentsOf: file),
              let session = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let photos = session["photos"] as? [[String: Any]]
        else { return nil }
        let present = photos.filter { photo in
            guard let address = photo["url"] as? String else { return false }
            return FileManager.default.fileExists(atPath: folder.appending(path: "photos/" + address.replacingOccurrences(of: "in/", with: "")).path)
        }
        guard !present.isEmpty else { return nil }
        return ["photos": present, "current": session["current"] as? Int ?? 0]
    }

    static func clear() {
        try? FileManager.default.removeItem(at: file)
        try? FileManager.default.removeItem(at: PhotoIntake.folder)
    }
}
