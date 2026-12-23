import SwiftUI
import UniformTypeIdentifiers

struct EditorView: View {
    @Bindable var model: EditorModel
    @State private var showsAbout = false
    @State private var barHeight: CGFloat = 0

    var body: some View {
        NavigationStack {
            WebEditorView(editor: model.web, barHeight: barHeight)
                .ignoresSafeArea()
                .overlay { if !model.isReady { Loading() } }
                .overlay(alignment: .center) { ReadingNote(reading: model.reading) }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    bottomBar.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
                }
                .ignoresSafeArea(.keyboard, edges: .bottom)
                .navigationTitle("參數邊框")
                .navigationBarTitleDisplayMode(.inline)
                .darkTopBar()
                .toolbar { topBar }
        }
        .sheet(isPresented: $model.showsPhotoPicker) {
            PhotoPicker(limit: model.pickerLimit, model: model).ignoresSafeArea()
        }
        .fileImporter(isPresented: $model.showsFileImporter, allowedContentTypes: [.image, .svg], allowsMultipleSelection: false) {
            model.importFile($0)
        } onCancellation: {
            model.picked([])
        }
        .sheet(item: $model.job, onDismiss: model.clearFinished) { ExportSheet(job: $0, model: model) }
        .sheet(isPresented: $showsAbout) { AboutView() }
        .alert(model.notice ?? "", isPresented: Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })) {
            Button("好") {}
        }
        .tint(Color("AccentColor"))
    }

    @ToolbarContentBuilder private var topBar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button("關於", systemImage: "info.circle") { showsAbout = true }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Button("加入照片", systemImage: "photo.badge.plus") { model.choosePhotos() }
                .keyboardShortcut("o")
                .disabled(!model.isReady)
        }
        if model.photoCount > 0 {
            if #available(iOS 26, *) { ToolbarSpacer(.fixed, placement: .topBarTrailing) }
            ToolbarItem(placement: .topBarTrailing) { saveButton }
        }
    }

    @ViewBuilder private var saveButton: some View {
        if model.photoCount > 1 {
            Menu("儲存") {
                Button("儲存這張", systemImage: "photo") { model.export(all: false) }
                Button("儲存全部 \(model.photoCount) 張", systemImage: "photo.stack") { model.export(all: true) }
            }
        } else {
            Button("儲存") { model.export(all: false) }.keyboardShortcut("s")
        }
    }

    private var bottomBar: some View {
        let isStart = model.isReady && model.photoCount == 0 && !model.isRestoring
        return VStack(spacing: 10) {
            if isStart {
                VStack(spacing: 8) {
                    Button { model.choosePhotos() } label: {
                        Label("選擇照片", systemImage: "photo.on.rectangle.angled").font(.headline).frame(maxWidth: .infinity)
                    }
                    .prominentButton()
                    if let count = model.unfinished {
                        Button("接著編輯上次的 \(count) 張") { model.continueLastTime() }
                            .secondaryButton()
                    }
                }
                .controlSize(.large)
                .frame(maxWidth: 420)
                .padding(.horizontal, 20)
            }
            TabStrip(model: model)
        }
        .opacity(model.hidesBars ? 0 : 1)
        .allowsHitTesting(!model.hidesBars)
        .frame(maxWidth: .infinity, maxHeight: model.hidesBars ? 0 : nil)
        .padding(.top, model.hidesBars ? 0 : isStart ? 30 : 14)
        // The page fades out under the bar, so neither gets in the way of reading the other.
        .background {
            LinearGradient(stops: [.init(color: Color("Page").opacity(0), location: 0), .init(color: Color("Page").opacity(isStart ? 1 : 0.92), location: isStart ? 0.14 : 0.55)], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
                .allowsHitTesting(false)
        }
        // Attached to the bar, so on iPad the question points at the bottom of the screen.
        .confirmationDialog("圖片從哪裡來？", isPresented: $model.asksImageSource, titleVisibility: .visible) {
            Button("從照片選") { model.imageFromPhotos() }
            Button("從檔案選") { model.imageFromFiles() }
            Button("取消", role: .cancel) {}
        }
        .onChange(of: model.asksImageSource) { if !model.asksImageSource { model.imageSourceClosed() } }
    }
}

/// The editor's eight sections, where the website has its row of tabs.
private struct TabStrip: View {
    let model: EditorModel

    var body: some View {
        HStack(spacing: 0) {
            ForEach(EditorModel.Tab.allCases) { tab in
                let isCurrent = model.tab == tab
                Button { model.select(tab) } label: {
                    VStack(spacing: 3) {
                        Image(systemName: tab.symbol)
                            .font(.system(size: 17, weight: isCurrent ? .semibold : .regular))
                            .frame(height: 21)
                            // Some symbols turn into words in Chinese.
                            .environment(\.locale, Locale(identifier: "en"))
                        Text(tab.title)
                            .font(.system(size: 10, weight: isCurrent ? .semibold : .medium))
                            .lineLimit(1)
                            .fixedSize()
                    }
                    .foregroundStyle(isCurrent ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isCurrent ? .isSelected : [])
                .accessibilityShowsLargeContentViewer { Label(tab.title, systemImage: tab.symbol) }
                .accessibilityIdentifier("tab-" + tab.rawValue)
            }
        }
        .padding(.horizontal, 8)
        .frame(maxWidth: 640)
        .sensoryFeedback(.selection, trigger: model.tab)
        .disabled(!model.isReady)
        .floatingBar()
    }
}

private struct Loading: View {
    var body: some View {
        Color("Stage").ignoresSafeArea().overlay { ProgressView().tint(.white) }
    }
}

private struct ReadingNote: View {
    let reading: (done: Int, of: Int)?

    var body: some View {
        if let reading {
            HStack(spacing: 10) {
                ProgressView()
                Text(reading.of > 1 ? "讀取照片 \(min(reading.done + 1, reading.of)) / \(reading.of)" : "讀取照片").font(.subheadline)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
            .background(.regularMaterial, in: .capsule)
        }
    }
}

extension View {
    /// The photo stands on a dark stage in light and dark mode, and the bar above it belongs to the stage.
    @ViewBuilder func darkTopBar() -> some View {
        if #available(iOS 26, *) {
            toolbarBackground(.hidden, for: .navigationBar).toolbarColorScheme(.dark, for: .navigationBar)
        } else {
            toolbarBackground(Color("Stage"), for: .navigationBar).toolbarBackground(.visible, for: .navigationBar).toolbarColorScheme(.dark, for: .navigationBar)
        }
    }

    /// Glass on iOS 26 and later, the usual bar before that.
    @ViewBuilder func floatingBar() -> some View {
        if #available(iOS 26, *) {
            glassEffect(.regular, in: .capsule).padding(.horizontal, 10)
        } else {
            frame(maxWidth: .infinity).background(.bar).overlay(alignment: .top) { Divider() }
        }
    }

    @ViewBuilder func prominentButton() -> some View {
        if #available(iOS 26, *) {
            foregroundStyle(Color("OnAccent")).buttonStyle(.glassProminent)
        } else {
            foregroundStyle(Color("OnAccent")).buttonStyle(.borderedProminent)
        }
    }

    @ViewBuilder func secondaryButton() -> some View {
        if #available(iOS 26, *) { buttonStyle(.glass) } else { buttonStyle(.bordered) }
    }
}
