import MNDesignSystem
import MNSharedUI
import SwiftUI

/// The app's root view (tech spec 4.7): one screen per `AppPhase`, the paused-service banner on top, the toasts, and
/// the environment every page reads (`\.appActions`, `\.realtimeStatus`, and in a store `StoreContext` and
/// `\.timeZone`). `MassageNoteApp` shows only this, after `AppLifecycle.prepare()`.
public struct AppRootView: View {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    public init() {}

    public var body: some View {
        AppPhaseView(model: model)
            .safeAreaInset(edge: .top, spacing: 0) {
                if let resumesAt = model.servicePause, model.isOnline {
                    ServicePausedBanner(resumesAt: resumesAt)
                        .padding(.horizontal, MNSpace.page)
                        .padding(.vertical, MNSpace.item)
                        .background(MNColor.ground)
                }
            }
            .offlineNotice()
            .tint(MNColor.text)
            .environment(\.appActions, model.actions)
            .environment(\.realtimeStatus, model.realtimeStatus)
            .toastHost(model.toasts)
            .task { await model.run() }
            .onChange(of: scenePhase, initial: true) { _, phase in
                model.sceneDidChange(isActive: phase == .active)
            }
            .onOpenURL { url in
                AppLifecycle.handleOpenURL(url)
            }
    }
}
