import Dependencies
import Foundation
import MNAPI
import MNModels

/// Offline stand-ins for `#Preview` blocks: the code always finds the mockup's store and the request waits for
/// approval, so a preview can be tapped through without the network. Never used by the app.
enum JoinStorePreview {
    /// The mockup's store with a made-up id and code.
    nonisolated static let target = StoreAccessTarget(
        id: "7a000000-0000-4000-8000-000000000001",
        storeCode: "418203",
        name: "Willow Massage",
    )

    static func dependencies(_ values: inout DependencyValues) {
        values.storeClient.resolveCode = { _ in target }
        values.storeClient.requestJoin = { _, input, _ in
            JoinStoreResponse(autoMatched: false, requestedDisplayName: input.displayName, status: .pending)
        }
        values.accountClient.signOut = { _ in }
    }

    /// The page at `step`, with the name prefilled as AppFeature does.
    static func model(isRoot: Bool, step: JoinStoreStep = .enterCode) -> JoinStoreModel {
        withDependencies(dependencies) {
            JoinStoreModel(defaultDisplayName: "Grace", isRoot: isRoot, step: step)
        }
    }
}
