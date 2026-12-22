import SwiftUI

/// The host app of the snapshot tests (apps/ios/docs/MODULES.md, "Snapshot tests"): one blank scene, nothing else.
/// The snapshot tests need a real `UIWindowScene` so system bars, sheets and Liquid Glass render; the real app is not
/// used as the host because it starts Firebase and the API session when it launches.
@main
struct SnapshotHostApp: App {
    var body: some Scene {
        WindowGroup {
            Color.white.ignoresSafeArea()
        }
    }
}
