import SwiftUI
import WebKit

/// The editor page and the messages between it and the app.
/// The page is the one on the website (index.html in this repo); in the app it leaves its bars, the photo picker,
/// saving and sharing to the code here.
@MainActor
final class WebEditor: NSObject {
    weak var model: EditorModel?
    private lazy var tap = UISelectionFeedbackGenerator()
    private var patience: Task<Void, Never>?

    /// The app comes in Traditional Chinese and English; everyone else gets English.
    nonisolated static let isChinese = Bundle.main.preferredLocalizations.first?.hasPrefix("zh") == true

    /// Made when it is first shown. A web view that exists before UIKit has started crashes the app at the first touch.
    private(set) lazy var view = makeView()

    private func makeView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(PageServer(), forURLScheme: PageServer.scheme)
        // The page picks its colour handling by what it runs in, so it has to see the same engine as in Safari.
        configuration.applicationNameForUserAgent = "Version/\(UIDevice.current.systemVersion) Mobile/15E148 Safari/604.1"
        configuration.defaultWebpagePreferences.preferredContentMode = .mobile
        // The page speaks the language iOS has picked for the app.
        configuration.userContentController.addUserScript(WKUserScript(source: "window.PF_LANG = '\(Self.isChinese ? "zh" : "en")'", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.addUserScript(WKUserScript(source: "window.__lab = '\(ProcessInfo.processInfo.environment["LAB"] ?? "a")'", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if let script = Settings.script {
            configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "pframe")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsLinkPreview = false
        view.isOpaque = false
        view.backgroundColor = UIColor(named: "Stage")
        view.underPageBackgroundColor = UIColor(named: "Stage")
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.keyboardDismissMode = .interactive
        if #available(iOS 26, *) {
            // The page paints the area under the navigation bar itself.
            view.scrollView.topEdgeEffect.isHidden = true
        }
        #if DEBUG
        view.isInspectable = true
        #endif
        open(in: view)
        return view
    }

    /// The page reports within seconds that it is ready. Now and then one of WebKit's processes ends on the way,
    /// when the phone is short of memory, and nothing more comes; then it is loaded once more.
    private func open(in view: WKWebView) {
        view.load(URLRequest(url: PageServer.page))
        patience?.cancel()
        patience = Task { [weak self, weak view] in
            for _ in 0..<3 {
                try? await Task.sleep(for: .seconds(30))
                guard !Task.isCancelled, let self, let view, self.model?.isReady == false else { return }
                view.load(URLRequest(url: PageServer.page))
            }
        }
    }

    func call(_ script: String, _ arguments: [String: Any] = [:]) {
        view.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page) { result in
            if case .failure(let error) = result { print("page:", script, error) }
        }
    }

    /// Both return when the photos are open, or false when the page went away meanwhile.
    func add(_ photos: [IncomingPhoto]) async -> Bool { await finish("await window.pframe.add(items)", ["items": photos.map(\.message)]) }
    func restore(_ session: [String: Any]) async -> Bool { await finish("await window.pframe.restore(session)", ["session": session]) }

    private func finish(_ script: String, _ arguments: [String: Any]) async -> Bool {
        do {
            _ = try await view.callAsyncJavaScript(script, arguments: arguments, in: nil, contentWorld: .page)
            return true
        } catch {
            print("page:", script, error)
            return false
        }
    }
}

extension WebEditor: WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, let model,
              let body = message.body as? [String: Any], let kind = body["t"] as? String
        else { return (nil, nil) }
        func int(_ key: String) -> Int { (body[key] as? NSNumber)?.intValue ?? 0 }
        func text(_ key: String) -> String { body[key] as? String ?? "" }

        switch kind {
        case "ready":
            model.pageIsReady()
        case "state":
            model.update(tab: text("tab"), count: int("count"), room: int("room"), files: body["files"] as? [String], overlay: body["overlay"] as? Bool ?? false)
        case "keep":
            Session.save(text("json"))
        case "settings":
            Settings.save(text("json"))
        case "tap":
            tap.selectionChanged()
        case "pick":
            let photos = text("kind") == "photos"
            let chosen = await model.pick(photos: photos, max: int("max"))
            return photos ? (chosen.map(\.message), nil) : (chosen.first?.message, nil)
        case "export":
            model.exportBegan(int("n"))
        case "progress":
            model.job?.current = int("i")
            model.job?.note = ""
        case "note":
            model.job?.note = text("text")
        case "result":
            model.exportFinished(text("id"), name: text("name"), width: int("w"), height: int("h"), bytes: int("bytes"), kept: body["kept"] as? [String] ?? [])
        case "failed":
            model.job?.failed += 1
        case "done":
            model.exportEnded()
        default:
            break
        }
        return (nil, nil)
    }
}

extension WebEditor: WKNavigationDelegate, WKUIDelegate {
    /// Only the app's own pages open here. Web links go to Safari.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if url.scheme == PageServer.scheme || url.scheme == "about" { return .allow }
        if action.navigationType == .linkActivated { await UIApplication.shared.open(url) }
        return .cancel
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        model?.pageWentAway()
        open(in: webView)
    }
}

/// The page fills the screen behind the bars. It learns how much of it they cover from the safe area,
/// so the last card can be scrolled clear of the tab strip.
struct WebEditorView: UIViewControllerRepresentable {
    let editor: WebEditor
    let barHeight: CGFloat

    func makeUIViewController(context: Context) -> Host { Host(page: editor.view) }
    func updateUIViewController(_ host: Host, context: Context) { host.additionalSafeAreaInsets.bottom = barHeight }

    final class Host: UIViewController {
        private let page: WKWebView

        init(page: WKWebView) {
            self.page = page
            super.init(nibName: nil, bundle: nil)
        }

        @available(*, unavailable) required init?(coder: NSCoder) { nil }

        override func loadView() { view = page }
    }
}
