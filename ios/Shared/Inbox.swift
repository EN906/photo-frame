import Foundation

/// Photos on their way into the app: the share extension leaves them here, the app picks them up.
enum Inbox {
    /// From Info.plist, so the test build and the App Store build each use their own group.
    static var group: String { Bundle.main.object(forInfoDictionaryKey: "PFAppGroup") as? String ?? "" }

    static var folder: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appending(path: "Inbox", directoryHint: .isDirectory)
    }

    /// Copies a photo in. The number in front keeps the order the photos were chosen in.
    static func put(_ file: URL, name: String, order: Int) throws {
        guard let folder else { throw CocoaError(.fileNoSuchFile) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let number = String(format: "%013d-%03d", Int(Date().timeIntervalSince1970 * 1000), order)
        let plain = name.replacingOccurrences(of: "/", with: "_")
        try FileManager.default.copyItem(at: file, to: folder.appending(path: number + "-" + plain))
    }

    static func waiting() -> [URL] {
        guard let folder, let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) else { return [] }
        return files.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    /// The photo's own name, without the number put() adds.
    static func name(of file: URL) -> String {
        file.lastPathComponent.split(separator: "-", maxSplits: 2).last.map(String.init) ?? file.lastPathComponent
    }
}
