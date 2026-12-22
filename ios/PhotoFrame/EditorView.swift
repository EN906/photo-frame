import SwiftUI
import UniformTypeIdentifiers

struct EditorView: View {
    @Bindable var model: EditorModel
    @State private var showsAbout = false

    var body: some View {
        NavigationStack {
            WebEditorView(editor: model.web)
                .ignoresSafeArea()
                .overlay { if !model.isReady { Loading() } }
                .overlay(alignment: .center) { ReadingNote(reading: model.reading) }
                .safeAreaInset(edge: .bottom, spacing: 0) { bottomBar }
                .ignoresSafeArea(.keyboard, edges: .bottom)
                .navigationTitle("參數邊框")
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(.hidden, for: .navigationBar)
                .toolbarColorScheme(.dark, for: .navigationBar)
                .toolbar { topBar }
        }
        .sheet(isPresented: $model.showsPhotoPicker) {
            PhotoPicker(limit: model.pickerLimit, model: model).ignoresSafeArea()
        }
        .fileImporter(isPresented: $model.showsFileImporter, allowedContentTypes: [.image, .svg]) { model.importFiles($0) }
        .sheet(item: $model.job) { ExportSheet(job: $0, model: model) }
        .sheet(isPresented: $showsAbout) { AboutView() }
        .alert(model.notice ?? "", isPresented: Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })) {
            Button("好") {}
        }
    }

    @ToolbarContentBuilder private var topBar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            Button("關於", systemImage: "info.circle") { showsAbout = true }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button("加入照片", systemImage: "photo.badge.plus") { model.choosePhotos() }
                .keyboardShortcut("o")
                .disabled(!model.isReady)
            if model.photoCount > 1 {
                Menu("輸出") {
                    Button("輸出這張", systemImage: "photo") { model.export(all: false) }
                    Button("輸出全部 \(model.photoCount) 張", systemImage: "photo.stack") { model.export(all: true) }
                }
            } else if model.photoCount == 1 {
                Button("輸出") { model.export(all: false) }
                    .keyboardShortcut("s")
            }
        }
    }

    private var bottomBar: some View {
        VStack(spacing: 10) {
            if model.isReady, model.photoCount == 0 {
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
    /// Glass on iOS 26 and later, the usual bar before that.
    @ViewBuilder func floatingBar() -> some View {
        if #available(iOS 26, *) {
            glassEffect(.regular, in: .capsule).padding(.horizontal, 10)
        } else {
            frame(maxWidth: .infinity).background(.bar).overlay(alignment: .top) { Divider() }
        }
    }

    @ViewBuilder func prominentButton() -> some View {
        if #available(iOS 26, *) { buttonStyle(.glassProminent) } else { buttonStyle(.borderedProminent) }
    }

    @ViewBuilder func secondaryButton() -> some View {
        if #available(iOS 26, *) { buttonStyle(.glass) } else { buttonStyle(.bordered) }
    }
}
