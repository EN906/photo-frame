import UIKit
import UniformTypeIdentifiers

/// 「照片調校」 in the share sheet: leaves the shared photos where the app picks them up, then opens the app.
/// If iOS does not let it open the app, it says so and the photos wait until the app is opened.
final class ShareViewController: UIViewController {
    private let spinner = UIActivityIndicatorView(style: .large)
    private let label = UILabel()
    private let done = UIButton(configuration: .borderedProminent())

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        label.text = String(localized: "加入照片…")
        label.font = .preferredFont(forTextStyle: .headline)
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textAlignment = .center
        done.configuration?.title = String(localized: "完成")
        done.isHidden = true
        done.addAction(UIAction { [weak self] _ in self?.extensionContext?.completeRequest(returningItems: nil) }, for: .touchUpInside)
        spinner.startAnimating()
        let stack = UIStackView(arrangedSubviews: [spinner, label, done])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 18
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
        ])
        Task { await receive() }
    }

    private func receive() async {
        let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
        let photos = items.flatMap { $0.attachments ?? [] }.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
        var count = 0
        for (order, photo) in photos.enumerated() where await copy(photo, order: order) { count += 1 }
        spinner.stopAnimating()
        guard count > 0 else { finish(String(localized: "這些照片讀不出來。可以打開「照片調校」，從裡面選照片。")); return }
        if await openApp() {
            extensionContext?.completeRequest(returningItems: nil)
        } else {
            finish(String(localized: "已加入 \(count) 張照片，打開「照片調校」就能編輯。"))
        }
    }

    private func finish(_ text: String) {
        label.text = text
        done.isHidden = false
    }

    private func copy(_ provider: NSItemProvider, order: Int) async -> Bool {
        for type in provider.photoTypes where await copy(provider, as: type, order: order) { return true }
        return false
    }

    private func copy(_ provider: NSItemProvider, as type: UTType, order: Int) async -> Bool {
        let suggested = provider.suggestedName
        return await withCheckedContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { file, _ in
                guard let file else { continuation.resume(returning: false); return }
                let name = suggested.map { ($0 as NSString).pathExtension.isEmpty ? $0 + "." + file.pathExtension : $0 } ?? file.lastPathComponent
                continuation.resume(returning: (try? Inbox.put(file, name: name, order: order)) != nil)
            }
        }
    }

    private func openApp() async -> Bool {
        guard let scheme = Bundle.main.object(forInfoDictionaryKey: "PFScheme") as? String, let url = URL(string: scheme + "://photos") else { return false }
        var responder: UIResponder? = self
        while let current = responder {
            if let application = current as? UIApplication { return await application.open(url, options: [:]) }
            responder = current.next
        }
        return false
    }
}
