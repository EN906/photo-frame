import SwiftUI

@main
struct PhotoFrameApp: App {
    @Environment(\.scenePhase) private var phase
    private let model = EditorModel.shared

    var body: some Scene {
        WindowGroup {
            EditorView(model: model)
                .onOpenURL { model.open($0) }
        }
        .onChange(of: phase) {
            if phase == .active { model.takeInbox() }
        }
    }
}
