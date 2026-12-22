import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The system photo picker. The app gets only the photos chosen in it and needs no permission.
struct PhotoPicker: UIViewControllerRepresentable {
    let limit: Int
    let model: EditorModel

    func makeUIViewController(context: Context) -> PHPickerViewController {
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = limit
        configuration.selection = .ordered
        // HEIC photos come as JPEG with their date, camera, location and HDR gain map, which the page reads in full.
        configuration.preferredAssetRepresentationMode = .compatible
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = context.coordinator
        // The choice can arrive after the picker has left the screen, when SwiftUI has let go of the coordinator.
        model.picker = context.coordinator
        return picker
    }

    func updateUIViewController(_ picker: PHPickerViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(model: model) }

    static func dismantleUIViewController(_ picker: PHPickerViewController, coordinator: Coordinator) {
        coordinator.closed()
    }

    @MainActor
    final class Coordinator: NSObject, PHPickerViewControllerDelegate {
        private let model: EditorModel
        private var hasChoice = false

        init(model: EditorModel) { self.model = model }

        func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
            guard !hasChoice else { return }
            hasChoice = true
            model.showsPhotoPicker = false
            guard !results.isEmpty else { model.picked([]); return }
            model.beginReading(results.count)
            let model = model
            Task {
                var photos: [IncomingPhoto] = [], failed = 0
                for result in results {
                    if let photo = try? await Self.load(result.itemProvider) { photos.append(photo) } else { failed += 1 }
                    model.readOne()
                }
                model.picked(photos, failed: failed)
            }
        }

        /// Swiping the picker away counts as choosing nothing, unless a choice still comes in.
        func closed() {
            Task {
                try? await Task.sleep(for: .seconds(2))
                if !hasChoice { model.picked([]) }
            }
        }

        private static func load(_ provider: NSItemProvider) async throws -> IncomingPhoto {
            let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.filter { $0.conforms(to: .image) }
            guard let type = types.first(where: { $0 == .jpeg }) ?? types.first else { throw PhotoIntake.Problem.unreadable }
            let suggested = provider.suggestedName
            return try await withCheckedThrowingContinuation { continuation in
                provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { file, error in
                    // The file is gone once this returns, so it is copied here.
                    continuation.resume(with: Result {
                        guard let file else { throw error ?? PhotoIntake.Problem.unreadable }
                        let name = suggested.map { ($0 as NSString).pathExtension.isEmpty ? $0 + "." + file.pathExtension : $0 }
                        return try PhotoIntake.adopt(file, name: name)
                    })
                }
            }
        }
    }
}
