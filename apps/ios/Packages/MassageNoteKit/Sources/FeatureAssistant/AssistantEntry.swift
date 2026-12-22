import MNSession
import MNSharedUI
import SwiftUI

// Entry point of FeatureAssistant (tech spec 9.12). Signature fixed.

/// The tab root, with its own `NavigationStack`. Reads `StoreContext`, `ToastCenter` and `\.appActions` from the
/// environment `AppFeature` sets up.
public struct AssistantRootView: View {
    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts
    @Environment(\.appActions) private var appActions

    public init() {}

    public var body: some View {
        NavigationStack {
            AssistantView(model: AssistantModel(context: context, toasts: toasts, appActions: appActions))
                // A new store context (another store, or the same store rebuilt) starts a new page model.
                .id(ObjectIdentifier(context))
        }
    }
}
