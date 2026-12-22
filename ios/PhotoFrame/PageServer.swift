import UniformTypeIdentifiers
import WebKit

/// Serves the editor page out of the app bundle, hands it the chosen photos (in/…) and takes the finished
/// pictures back (out/…). Everything stays on the device; nothing here uses the network.
final class PageServer: NSObject, WKURLSchemeHandler {
    static let scheme = "pframe"
    static let page = URL(string: "pframe://app/index.html")!

    /// Finished pictures wait here until they are saved or shared.
    static let finished = URL.temporaryDirectory.appending(path: "out", directoryHint: .isDirectory)

    private static let bundled = ["index.html", "privacy.html", "licenses.html", "vendor/", "fonts/", "licenses/"]

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let path = String(url.path(percentEncoded: false).drop { $0 == "/" })
        if task.request.httpMethod == "POST" {
            answer(task, url, status: receive(task.request, at: path) ? 200 : 500)
        } else if let file = file(for: path), let data = try? Data(contentsOf: file, options: .mappedIfSafe) {
            answer(task, url, status: 200, type: Self.type(of: file), body: data)
        } else {
            answer(task, url, status: 404)
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}

    private func file(for path: String) -> URL? {
        guard !path.contains("..") else { return nil }
        if path.hasPrefix("in/") { return PhotoIntake.folder.appending(path: String(path.dropFirst(3))) }
        guard Self.bundled.contains(where: { $0.hasSuffix("/") ? path.hasPrefix($0) : path == $0 }) else { return nil }
        return Bundle.main.resourceURL?.appending(path: path)
    }

    private func receive(_ request: URLRequest, at path: String) -> Bool {
        guard path.hasPrefix("out/"), !path.contains(".."), let body = request.httpBody ?? request.httpBodyStream.map(Self.read), !body.isEmpty else { return false }
        do {
            try FileManager.default.createDirectory(at: Self.finished, withIntermediateDirectories: true)
            try body.write(to: Self.finished.appending(path: String(path.dropFirst(4))))
            return true
        } catch {
            return false
        }
    }

    private static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 1 << 18)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { data.append(buffer, count: count) }
        return data
    }

    private static func type(of file: URL) -> String {
        switch file.pathExtension.lowercased() {
        case "html": "text/html; charset=utf-8"
        case "js": "text/javascript; charset=utf-8"
        case "css": "text/css; charset=utf-8"
        case "txt": "text/plain; charset=utf-8"
        case "woff2": "font/woff2"
        default: "application/octet-stream"
        }
    }

    private func answer(_ task: any WKURLSchemeTask, _ url: URL, status: Int, type: String = "text/plain", body: Data = Data()) {
        let headers = ["Content-Type": type, "Content-Length": String(body.count), "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(body)
        task.didFinish()
    }
}
