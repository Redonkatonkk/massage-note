import MNDesignSystem
import SafariServices
import SwiftUI

/// `SFSafariViewController` for a page of the web app (help, privacy, the web's store settings). Present it with
/// `.fullScreenCover(item:)`; its own `完成` button calls `onFinish`, which must clear the item.
public struct SafariView: UIViewControllerRepresentable {
    private let url: URL
    private let onFinish: @MainActor () -> Void

    public init(url: URL, onFinish: @escaping @MainActor () -> Void) {
        self.url = url
        self.onFinish = onFinish
    }

    public func makeUIViewController(context: Context) -> SFSafariViewController {
        let controller = SFSafariViewController(url: url)
        controller.dismissButtonStyle = .done
        controller.preferredControlTintColor = UIColor(MNColor.text)
        controller.delegate = context.coordinator
        return controller
    }

    public func updateUIViewController(_: SFSafariViewController, context: Context) {
        context.coordinator.onFinish = onFinish
    }

    public func makeCoordinator() -> Coordinator {
        Coordinator(onFinish: onFinish)
    }

    /// Reports `完成`: SwiftUI must learn that the cover closed, or the item stays set and the page cannot reopen.
    public final class Coordinator: NSObject, SFSafariViewControllerDelegate {
        var onFinish: @MainActor () -> Void

        init(onFinish: @escaping @MainActor () -> Void) {
            self.onFinish = onFinish
        }

        public nonisolated func safariViewControllerDidFinish(_: SFSafariViewController) {
            MainActor.assumeIsolated { onFinish() }
        }
    }
}
