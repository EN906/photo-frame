import Foundation

/// A copy of what the page remembers between photos: output settings, camera names, logo and watermark.
/// iOS may clear a web view's own storage when space runs low; the page then gets this copy back before it starts.
enum Settings {
    private static let file = URL.applicationSupportDirectory.appending(path: "settings.json")

    /// JSON: the name and the text of everything in the page's localStorage.
    static func save(_ json: String) { try? Data(json.utf8).write(to: file, options: .atomic) }

    static func load() -> String? { try? String(contentsOf: file, encoding: .utf8) }

    static var script: String? {
        load().map { "try { if (!localStorage.length) for (const [k, v] of Object.entries(\($0))) localStorage.setItem(k, v); } catch (e) { console.warn(e); }" }
    }
}
