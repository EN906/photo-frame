import Foundation
import UniformTypeIdentifiers

extension NSItemProvider {
    /// In which forms to ask for a photo, best first: the photo as it was taken, with its HDR part, then the system's own
    /// JPEG of it, and RAW last, because the JPEG of a RAW photo looks the way Photos shows it.
    var photoTypes: [UTType] {
        let images = registeredTypeIdentifiers.compactMap { UTType($0) }.filter { $0.conforms(to: .image) }
        return images.filter { !$0.conforms(to: .rawImage) } + [.jpeg] + images.filter { $0.conforms(to: .rawImage) }
    }
}
