@testable import AppFeature
@testable import FeatureBoard
import MNCore
import MNDesignSystem
import MNModels
@testable import MNSession
import MNSharedUI
import MNTestSupport
import SwiftUI
import Testing

/// The store a snapshot shows: Willow Massage opened by Helen (owner) or Mei Lin (employee), its opening reads done.
@MainActor
struct SnapshotStore {
    let viewer: SnapshotViewer
    let context: StoreContext
    let toasts = ToastCenter()

    /// Opens the store for `viewer` the way AppFeature does (`StoreContext.load()`), against `SnapshotAPI`.
    static func open(_ viewer: SnapshotViewer) async throws -> SnapshotStore {
        SnapshotAPI.prepare()
        SnapshotAPI.viewer.setValue(viewer)
        let membership = switch viewer {
        case .owner: SampleData.ownerMe.memberships[0]
        case .employee: SampleData.employeeMe.memberships[0]
        }
        let context = StoreContext(membership: membership, memberships: [membership])
        await context.load()
        try #require(context.status.value != nil, "the store did not open")
        return SnapshotStore(viewer: viewer, context: context)
    }

    /// A board page model for the 记工 tab (`BoardRootView` shows it instead of making one), so a test can open its
    /// sheets and pages.
    func boardModel() -> BoardModel {
        BoardModel(context: context, toasts: toasts)
    }

    /// The app's tab bar on `tab`, as `StoreRootView` shows it once the store is open, with `board` as the 记工 page.
    func tabs(_ tab: AppTab = .board, board: BoardModel? = nil) -> some View {
        root(tabBar(tab, board: board))
    }

    /// `tabs(_:board:)` without the environment, to wrap in something first.
    func tabBar(_ tab: AppTab = .board, board: BoardModel? = nil) -> some View {
        StoreTabView(showsInsights: context.canManage, selection: tab)
            .environment(\.boardModelOverride, board)
    }

    /// What `AppRootView` and `StoreRootView` give every page: the store and its time zone, the tint, the app actions,
    /// realtime 已同步 and the toasts.
    func root(_ content: some View) -> some View {
        content
            .environment(context)
            .environment(\.timeZone, context.timeZone)
            .tint(MNColor.text)
            .environment(\.appActions, .noop)
            .environment(\.realtimeStatus, .synced)
            .toastHost(toasts)
    }

    /// Ends the store's change streams once its page is gone.
    func close() {
        context.close()
    }
}

/// The environment `AppRootView` gives the screens shown before a store is open (sign-in, join a store). `content`
/// is made after the fake API is installed, since its models read their dependencies when they are made.
@MainActor
func snapshotAccountRoot(_ content: () -> some View) -> some View {
    SnapshotAPI.prepare()
    return content()
        .tint(MNColor.text)
        .environment(\.appActions, .noop)
        .environment(\.realtimeStatus, .synced)
        .toastHost(ToastCenter())
}
