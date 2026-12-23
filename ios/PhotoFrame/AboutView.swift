import SwiftUI
import WebKit

struct AboutView: View {
    @Environment(\.dismiss) private var dismiss

    private var version: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "", build = info?["CFBundleVersion"] as? String ?? ""
        return String(localized: "\(version)（\(build)）")
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    LabeledContent("版本", value: version)
                    LabeledContent("開發者", value: "EN906")
                } footer: {
                    Text("照片只在這台裝置上處理，不會上傳。")
                }
                Section {
                    NavigationLink("隱私權政策") { DocumentPage(file: "privacy.html").navigationTitle("隱私權政策") }
                    NavigationLink("開源授權") { DocumentPage(file: "licenses.html").navigationTitle("開源授權") }
                }
                Section {
                    Link("問題回報", destination: URL(string: "https://github.com/EN906/photo-frame/issues")!)
                } footer: {
                    Text("會在瀏覽器打開 GitHub。留言是公開的，請不要貼不想公開的照片。")
                }
            }
            .navigationTitle("關於照片調校")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
    }
}

/// One of the documents that also stand on the website, read from the app itself.
struct DocumentPage: View {
    let file: String

    var body: some View {
        Reader(file: file).ignoresSafeArea(edges: .bottom).navigationBarTitleDisplayMode(.inline)
    }

    private struct Reader: UIViewRepresentable {
        let file: String

        func makeCoordinator() -> Links { Links() }

        func makeUIView(context: Context) -> WKWebView {
            let configuration = WKWebViewConfiguration()
            configuration.setURLSchemeHandler(PageServer(), forURLScheme: PageServer.scheme)
            let view = WKWebView(frame: .zero, configuration: configuration)
            view.navigationDelegate = context.coordinator
            view.uiDelegate = context.coordinator
            view.isOpaque = false
            view.backgroundColor = .systemBackground
            // The privacy policy has its English part further down on the same page.
            view.load(URLRequest(url: URL(string: "pframe://app/\(file)?app" + (WebEditor.isChinese ? "" : "#english"))!))
            return view
        }

        func updateUIView(_ view: WKWebView, context: Context) {}
    }

    /// Web links open in Safari.
    @MainActor
    final class Links: NSObject, WKNavigationDelegate, WKUIDelegate {
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let url = action.request.url else { return .cancel }
            if url.scheme == PageServer.scheme { return .allow }
            await UIApplication.shared.open(url)
            return .cancel
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
            return nil
        }
    }
}
