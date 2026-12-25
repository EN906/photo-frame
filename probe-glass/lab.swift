import AppKit
import WebKit
final class Lab: NSObject, WKNavigationDelegate {
    var web: WKWebView!, win: NSWindow!
    func go(_ url: URL, _ js: String) {
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 500, height: 400)); web.navigationDelegate = self
        win = NSWindow(contentRect: web.frame, styleMask: [.titled], backing: .buffered, defer: false); win.contentView = web; win.makeKeyAndOrderFront(nil)
        self.js = js; web.load(URLRequest(url: url))
    }
    var js = ""
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        w.callAsyncJavaScript("return await " + js, arguments: [:], in: nil, in: .page) { r in
            switch r { case .success(let v): print("LAB\n\(v)"); case .failure(let e): print("LAB error \(e)") }
            fflush(stdout); exit(0)
        }
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { print("LAB page process ended"); fflush(stdout); exit(1) }
}
let app = NSApplication.shared; app.setActivationPolicy(.regular)
let lab = Lab(); lab.go(URL(string: CommandLine.arguments[1])!, CommandLine.arguments[2]); app.activate(ignoringOtherApps: true); app.run()
