import SwiftUI

/// One finished picture on its way to the photo library or another app.
struct FinishedPhoto: Identifiable {
    let id: String
    let file: URL
    let width: Int
    let height: Int
    let bytes: Int
    /// What the file carries over from the original, such as 拍攝資訊, 位置 or HDR.
    let kept: [String]
    var isSaved = false
}

@MainActor @Observable
final class ExportJob: Identifiable {
    nonisolated let id = UUID()
    let total: Int
    var current = 0
    var note = ""
    var photos: [FinishedPhoto] = []
    var failed = 0
    var isFinished = false

    init(total: Int) { self.total = total }
}

/// Shows the finished pictures and saves or shares them.
struct ExportSheet: View {
    @Bindable var job: ExportJob
    let model: EditorModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var shown: String?
    @State private var isSaving = false
    @State private var asksForAccess = false
    @State private var problem: String?

    private var current: FinishedPhoto? { job.photos.first { $0.id == shown } ?? job.photos.first }
    private var allSaved: Bool { job.photos.allSatisfy(\.isSaved) }

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                gallery
                if let current { details(of: current) }
                if !job.photos.isEmpty { actions }
                if job.failed > 0, job.isFinished {
                    Text("有 \(job.failed) 張沒有完成。可以先關掉放大修復，或在「輸出」縮小長邊再試一次。")
                        .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 12)
            .navigationTitle(job.total > 1 ? "儲存 \(job.total) 張" : "儲存這張")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if job.isFinished { Button("完成") { dismiss() } } else { Button("取消") { model.cancelExport() } }
                }
            }
        }
        .interactiveDismissDisabled(!job.isFinished || isSaving)
        .alert("沒有加入照片的權限", isPresented: $asksForAccess) {
            Button("打開設定") { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }
            Button("取消", role: .cancel) {}
        } message: {
            Text("在設定裡允許「照片調校」加入照片，就能直接存到相簿。也可以按「分享」再選「儲存影像」。")
        }
        .alert("沒有存成功", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            Button("好") {}
        } message: {
            Text(problem ?? "")
        }
        .sensoryFeedback(.success, trigger: allSaved && !job.photos.isEmpty) { !$0 && $1 }
    }

    @ViewBuilder private var gallery: some View {
        if job.photos.isEmpty {
            VStack(spacing: 14) {
                if job.isFinished {
                    Image(systemName: "exclamationmark.triangle").font(.largeTitle).foregroundStyle(.secondary)
                } else {
                    ProgressView().controlSize(.large)
                    Text(progressText).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            TabView(selection: Binding(get: { shown ?? job.photos.first?.id }, set: { shown = $0 })) {
                ForEach(job.photos) { photo in
                    ZoomablePhoto(file: photo.file).tag(Optional(photo.id))
                }
            }
            .tabViewStyle(.page(indexDisplayMode: job.photos.count > 1 ? .automatic : .never))
            .indexViewStyle(.page(backgroundDisplayMode: .always))
            .background(Color("Stage"), in: .rect(cornerRadius: 16))
            .clipShape(.rect(cornerRadius: 16))
        }
    }

    private var progressText: String {
        let count = job.total > 1 ? String(localized: "製作中 \(job.current + 1) / \(job.total)") : String(localized: "製作中")
        return job.note.isEmpty ? count : String(localized: "\(count)・\(job.note)")
    }

    /// Size, weight and what came along from the original.
    private func facts(_ photo: FinishedPhoto) -> String {
        let size = "\(photo.width) × \(photo.height)", weight = Int64(photo.bytes).formatted(.byteCount(style: .file))
        if photo.kept.isEmpty { return String(localized: "\(size)・\(weight)") }
        let kept = photo.kept.joined(separator: String(localized: "、"))
        return String(localized: "\(size)・\(weight)・含\(kept)")
    }

    private func details(of photo: FinishedPhoto) -> some View {
        VStack(spacing: 3) {
            Text(photo.file.lastPathComponent).font(.footnote.weight(.medium)).lineLimit(1).truncationMode(.middle)
            Text(facts(photo))
                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            if !job.isFinished { Text(progressText).font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("result-details")
    }

    private var actions: some View {
        VStack(spacing: 10) {
            if allSaved {
                Label("已存到相簿", systemImage: "checkmark.circle.fill")
                    .font(.headline)
                    .foregroundStyle(.green)
                    .padding(.vertical, 12)
            } else {
                Button { save(job.photos) } label: {
                    Group {
                        if isSaving {
                            ProgressView()
                        } else {
                            Label(job.photos.count > 1 ? "全部存到相簿（\(job.photos.count) 張）" : "存到相簿", systemImage: "square.and.arrow.down")
                        }
                    }
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                }
                .prominentButton()
                .disabled(!job.isFinished || isSaving)
                .accessibilityIdentifier("save")
            }

            HStack(spacing: 10) {
                if job.photos.count > 1, !allSaved, let current {
                    Button { save([current]) } label: {
                        Label(current.isSaved ? "這張已存" : "只存這張", systemImage: current.isSaved ? "checkmark" : "photo").frame(maxWidth: .infinity)
                    }
                    .disabled(isSaving || current.isSaved)
                }
                ShareLink(items: job.photos.map(\.file)) {
                    Label("分享", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
                }
                .disabled(!job.isFinished)
            }
            .secondaryButton()
        }
        .controlSize(.large)
        .frame(maxWidth: 460)
    }

    private func save(_ photos: [FinishedPhoto]) {
        let photos = photos.filter { !$0.isSaved }
        guard !photos.isEmpty else { return }
        isSaving = true
        Task {
            defer { isSaving = false }
            do {
                try await PhotoSaver.save(photos.map(\.file))
                for photo in photos {
                    if let i = job.photos.firstIndex(where: { $0.id == photo.id }) { job.photos[i].isSaved = true }
                }
            } catch PhotoSaver.Problem.notAllowed {
                asksForAccess = true
            } catch {
                problem = String(localized: "可能是空間不足。清出一些空間再試一次，或按「分享」存到別的地方。")
            }
        }
    }
}

/// A picture that can be pinched and double-tapped to zoom, shown in HDR when the file has it.
struct ZoomablePhoto: UIViewRepresentable {
    let file: URL

    func makeUIView(context: Context) -> ZoomView { ZoomView(file: file) }
    func updateUIView(_ view: ZoomView, context: Context) {}

    final class ZoomView: UIScrollView, UIScrollViewDelegate {
        private let picture = UIImageView()

        init(file: URL) {
            super.init(frame: .zero)
            delegate = self
            maximumZoomScale = 8
            showsHorizontalScrollIndicator = false
            showsVerticalScrollIndicator = false
            contentInsetAdjustmentBehavior = .never
            picture.contentMode = .scaleAspectFit
            picture.preferredImageDynamicRange = .high
            picture.isAccessibilityElement = true
            picture.accessibilityLabel = String(localized: "成品預覽")
            addSubview(picture)
            let twice = UITapGestureRecognizer(target: self, action: #selector(toggleZoom))
            twice.numberOfTapsRequired = 2
            addGestureRecognizer(twice)
            var options = UIImageReader.Configuration()
            options.prefersHighDynamicRange = true
            options.preparesImagesForDisplay = true
            // Sharp when zoomed in, without holding a 40-megapixel picture in memory.
            options.preferredThumbnailSize = CGSize(width: 4096, height: 4096)
            let reader = UIImageReader(configuration: options)
            Task { [weak self] in
                let image = await reader.image(contentsOf: file)
                self?.picture.image = image ?? UIImage(contentsOfFile: file.path)
            }
        }

        @available(*, unavailable) required init?(coder: NSCoder) { nil }

        override func layoutSubviews() {
            super.layoutSubviews()
            if zoomScale == 1 { picture.frame = bounds; contentSize = bounds.size }
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }

        @objc private func toggleZoom(_ tap: UITapGestureRecognizer) {
            if zoomScale > 1 { setZoomScale(1, animated: true); return }
            let point = tap.location(in: picture), size = CGSize(width: bounds.width / 3, height: bounds.height / 3)
            zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }
    }
}
