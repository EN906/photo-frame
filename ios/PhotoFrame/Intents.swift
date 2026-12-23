import AppIntents
import UniformTypeIdentifiers

/// For the Shortcuts app: opens the editor with the given photos, for example from a shortcut in the share sheet.
struct AddPhotosIntent: AppIntent {
    static let title: LocalizedStringResource = "加入照片"
    static let description = IntentDescription("把照片放進照片調校，接著調整和輸出。")
    static let openAppWhenRun = true

    @Parameter(title: "要加入的照片", supportedTypeIdentifiers: ["public.image"])
    var photos: [IntentFile]

    static var parameterSummary: some ParameterSummary { Summary("用照片調校編輯\(\.$photos)") }

    @MainActor
    func perform() async throws -> some IntentResult {
        var ready: [IncomingPhoto] = []
        for photo in photos {
            let file = URL.temporaryDirectory.appending(path: UUID().uuidString)
            try photo.data.write(to: file)
            defer { try? FileManager.default.removeItem(at: file) }
            if let adopted = try? PhotoIntake.adopt(file, name: photo.filename) { ready.append(adopted) }
        }
        EditorModel.shared.add(ready)
        return .result()
    }
}

struct ChoosePhotosIntent: AppIntent {
    static let title: LocalizedStringResource = "選擇照片"
    static let description = IntentDescription("打開照片調校並選擇照片。")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        EditorModel.shared.choosePhotos()
        return .result()
    }
}

struct PhotoFrameShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: ChoosePhotosIntent(), phrases: ["用\(.applicationName)選照片", "打開\(.applicationName)選照片"], shortTitle: "選擇照片", systemImageName: "photo.badge.plus")
    }
}
