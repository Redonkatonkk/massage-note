import AppFeature
import SwiftUI

/// Entry point. All behavior lives in the MassageNoteKit package; see apps/ios/docs/MODULES.md.
@main
struct MassageNoteApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    init() {
        // Before any view or dependency exists: the live session credentials, then Firebase.
        AppLifecycle.prepare()
    }

    var body: some Scene {
        WindowGroup {
            AppRootView()
        }
    }
}
