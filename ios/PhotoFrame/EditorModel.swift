import SwiftUI
import UniformTypeIdentifiers

/// What the app's own bars and screens show, and what they ask the editor page to do.
@MainActor @Observable
final class EditorModel {
    static let shared = EditorModel()

    enum Tab: String, CaseIterable, Identifiable {
        case photo, fix, dof, style, filter, text, wm, layout, out

        var id: Self { self }

        var title: String {
            switch self {
            case .photo: String(localized: "照片", table: "Tabs")
            case .fix: String(localized: "修復", table: "Tabs")
            case .dof: String(localized: "散景", table: "Tabs")
            case .style: String(localized: "風格", table: "Tabs")
            case .filter: String(localized: "濾鏡", table: "Tabs")
            case .text: String(localized: "文字", table: "Tabs")
            case .wm: String(localized: "浮水印", table: "Tabs")
            case .layout: String(localized: "版面", table: "Tabs")
            case .out: String(localized: "輸出", table: "Tabs")
            }
        }

        var symbol: String {
            switch self {
            case .photo: "photo"
            case .fix: "wand.and.stars"
            case .dof: "camera.aperture"
            case .style: "circle.lefthalf.filled"
            case .filter: "camera.filters"
            case .text: "textformat"
            case .wm: "signature"
            case .layout: "photo.artframe"
            case .out: "slider.horizontal.3"
            }
        }
    }

    private(set) var isReady = false
    private(set) var tab = Tab.fix
    private(set) var photoCount = 0
    /// The page shows something over itself, such as the detail view.
    private(set) var hidesBars = false
    private(set) var room = 30
    /// How many photos from last time can be picked up again. Nil once that has been answered.
    private(set) var unfinished: Int?
    private(set) var isRestoring = false

    /// The pictures being finished. AI repair can take a while, and the page stops working when the screen locks.
    var job: ExportJob? { didSet { UIApplication.shared.isIdleTimerDisabled = job.map { !$0.isFinished } ?? false } }
    var notice: String?
    /// Reading chosen photos, which takes a moment when they still have to come from iCloud.
    private(set) var reading: (done: Int, of: Int)?

    var showsPhotoPicker = false
    var showsFileImporter = false
    var asksImageSource = false
    private(set) var pickerLimit = 30

    @ObservationIgnored let web = WebEditor()
    /// Kept until the next time photos are chosen.
    @ObservationIgnored var picker: PhotoPicker.Coordinator?
    @ObservationIgnored private var reply: CheckedContinuation<[IncomingPhoto], Never>?
    @ObservationIgnored private var waiting: [IncomingPhoto] = []
    @ObservationIgnored private var opened: [URL] = []
    @ObservationIgnored private var takesInbox = false
    /// What was open when iOS closed the page.
    @ObservationIgnored private var lost: [String: Any]?
    /// Handed to the page but not yet open in it, so their files have to stay.
    @ObservationIgnored private var underway: Set<String> = []

    private init() {
        web.model = self
        clearFinished()
        if let photos = Session.load()?["photos"] as? [[String: Any]] { unfinished = photos.count } else { Session.clear() }
    }

    // MARK: From the page

    func pageIsReady() {
        isReady = true
        if let lost {
            // iOS closed the page to free memory: put everything back without asking.
            restore(lost)
            self.lost = nil
        }
        if !waiting.isEmpty {
            hand(waiting)
            waiting = []
        }
    }

    func pageWentAway() {
        isReady = false
        lost = Session.load()
        keepFiles(of: lost)
        finishPick([])
        if let job, !job.isFinished { self.job = nil; notice = String(localized: "記憶體不足，這次沒有完成。照片和調整都還在，可以再試一次，或先在「輸出」縮小長邊。") }
    }

    /// `files` are the photos open in the page, nil while it is still taking some in.
    func update(tab: String, count: Int, room: Int, files: [String]?, overlay: Bool) {
        if let tab = Tab(rawValue: tab), tab != self.tab { self.tab = tab }
        if overlay != hidesBars { hidesBars = overlay }
        photoCount = count
        self.room = room
        if count > 0 { unfinished = nil }
        guard let files, unfinished == nil, waiting.isEmpty, opened.isEmpty, reading == nil else { return }
        underway.subtract(files)
        PhotoIntake.keepOnly(underway.union(files))
    }

    /// The page wants photos, or one picture for the logo or watermark.
    func pick(photos: Bool, max: Int) async -> [IncomingPhoto] {
        finishPick([])
        return await withCheckedContinuation { continuation in
            reply = continuation
            if photos {
                showPhotoPicker(limit: max)
            } else {
                asksImageSource = true
            }
        }
    }

    // MARK: From the app's own controls

    func select(_ tab: Tab) {
        self.tab = tab
        web.call("window.pframe.tab(name)", ["name": tab.rawValue])
    }

    func choosePhotos() {
        finishPick([])
        showPhotoPicker(limit: room)
    }

    func export(all: Bool) {
        web.call("window.pframe.export(all)", ["all": all])
    }

    func cancelExport() {
        web.call("window.pframe.cancel()")
        job = nil
    }

    func continueLastTime() {
        guard !isRestoring, let session = Session.load() else { unfinished = nil; return }
        keepFiles(of: session)
        restore(session)
    }

    private func restore(_ session: [String: Any]) {
        isRestoring = true
        Task {
            if await web.restore(session) { underway.subtract(files(of: session)) }
            isRestoring = false
        }
    }

    private func keepFiles(of session: [String: Any]?) { underway.formUnion(files(of: session)) }

    private func files(of session: [String: Any]?) -> [String] {
        (session?["photos"] as? [[String: Any]] ?? []).compactMap { $0["url"] as? String }
    }

    /// From when the page has them all, it says itself which ones are still open.
    private func hand(_ photos: [IncomingPhoto]) {
        Task { if await web.add(photos) { underway.subtract(photos.map(\.address)) } }
    }

    // MARK: Picking

    private func showPhotoPicker(limit: Int) {
        guard limit > 0 else {
            finishPick([])
            notice = String(localized: "一次最多 30 張，先移除幾張再加。")
            return
        }
        pickerLimit = min(limit, 30)
        showsPhotoPicker = true
    }

    func imageFromPhotos() { showPhotoPicker(limit: 1) }
    func imageFromFiles() { showsFileImporter = true }

    /// Called when the question where to take the picture from closes without a choice.
    func imageSourceClosed() {
        Task {
            try? await Task.sleep(for: .milliseconds(300))
            if !showsPhotoPicker, !showsFileImporter { finishPick([]) }
        }
    }

    func beginReading(_ count: Int) { reading = (0, count) }
    func readOne() { if let reading { self.reading = (reading.done + 1, reading.of) } }

    /// The picker is done. Photos the page asked for go back as its answer; the others are added to it.
    func picked(_ photos: [IncomingPhoto], failed: Int = 0) {
        reading = nil
        if failed > 0 { notice = String(localized: "有 \(failed) 張照片讀不出來。如果照片放在 iCloud，請確認有網路再試一次。") }
        if reply != nil { finishPick(photos) } else { add(photos) }
    }

    func importFile(_ result: Result<[URL], any Error>) {
        guard let url = try? result.get().first else { finishPick([]); return }
        let allowed = url.startAccessingSecurityScopedResource()
        defer { if allowed { url.stopAccessingSecurityScopedResource() } }
        if let photo = try? PhotoIntake.adopt(url) { picked([photo]) } else { picked([], failed: 1) }
    }

    private func finishPick(_ photos: [IncomingPhoto]) {
        underway.formUnion(photos.map(\.address))
        reply?.resume(returning: photos)
        reply = nil
    }

    func add(_ photos: [IncomingPhoto]) {
        guard !photos.isEmpty else { return }
        underway.formUnion(photos.map(\.address))
        if isReady { hand(photos) } else { waiting += photos }
    }

    // MARK: Photos from other apps

    /// A photo opened from Files, or the share extension calling the app.
    func open(_ url: URL) {
        guard url.isFileURL else { takeInbox(); return }
        opened.append(url)
        // Several photos arrive one by one; they are taken in together.
        guard opened.count == 1 else { return }
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            let files = opened
            opened = []
            await takeIn(files) { file in
                let allowed = file.startAccessingSecurityScopedResource()
                defer { if allowed { file.stopAccessingSecurityScopedResource() } }
                return try PhotoIntake.adopt(file)
            }
        }
    }

    func takeInbox() {
        guard !takesInbox else { return }
        let files = Inbox.waiting()
        guard !files.isEmpty else { return }
        takesInbox = true
        Task {
            await takeIn(files) { file in
                defer { try? FileManager.default.removeItem(at: file) }
                return try PhotoIntake.adopt(file, name: Inbox.name(of: file))
            }
            takesInbox = false
        }
    }

    /// Converting HEIC and RAW takes a moment, so it happens in the background with a note on the screen.
    private func takeIn(_ files: [URL], _ adopt: @escaping @Sendable (URL) throws -> IncomingPhoto) async {
        beginReading(files.count)
        var photos: [IncomingPhoto] = [], failed = 0
        for file in files {
            if let photo = await Task.detached(operation: { try? adopt(file) }).value { photos.append(photo) } else { failed += 1 }
            readOne()
        }
        reading = nil
        if failed > 0 { notice = String(localized: "有 \(failed) 個檔案打不開，可能不是照片。") }
        add(photos)
    }

    // MARK: Export

    /// The finished pictures are saved or shared by now, or not wanted.
    func clearFinished() { try? FileManager.default.removeItem(at: PageServer.finished) }

    func exportBegan(_ count: Int) { job = ExportJob(total: count) }

    func exportEnded() {
        job?.isFinished = true
        UIApplication.shared.isIdleTimerDisabled = false
    }

    func exportFinished(_ id: String, name: String, width: Int, height: Int, bytes: Int, kept: [String]) {
        guard let job else { return }
        // Its own folder, so two photos with the same name do not overwrite each other.
        let folder = PageServer.finished.appending(path: job.id.uuidString + "-" + id, directoryHint: .isDirectory)
        let file = folder.appending(path: name.replacingOccurrences(of: "/", with: "_"))
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try FileManager.default.moveItem(at: PageServer.finished.appending(path: id), to: file)
            job.photos.append(FinishedPhoto(id: id, file: file, width: width, height: height, bytes: bytes, kept: kept))
        } catch {
            job.failed += 1
        }
    }
}
