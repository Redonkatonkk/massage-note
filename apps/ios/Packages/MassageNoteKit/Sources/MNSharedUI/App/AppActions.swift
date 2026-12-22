import MNModels
import MNSession
import SwiftUI

/// App-level actions a feature page can trigger without depending on `AppFeature`.
///
/// `AppFeature` installs the live value at the root with `.environment(\.appActions, …)`; pages read it with
/// `@Environment(\.appActions) private var appActions`. Previews and tests get `.noop`.
public struct AppActions: Sendable {
    /// Re-reads `GET /me` and re-routes the app: needs-profile, no-store or the tab bar. In the tab bar the current
    /// store stays open. Returns the fresh account, or nil when the read failed (AppFeature shows that failure).
    /// Call it after a sign-in, after the profile name is filled in, and for "检查审批结果".
    public var reloadAccount: @MainActor @Sendable () async -> MeResponse?
    /// Opens another store: saves it as the last store and rebuilds the whole tab bar for it. A store that is not in
    /// the account's memberships yet (just joined) re-reads `GET /me` first.
    public var switchStore: @MainActor @Sendable (_ storeID: String) async -> Void
    /// Clears the local session (keychain, Firebase) and returns to sign-in, then shows `notice` as a toast when given.
    /// The caller has already sent `DELETE /auth/session` (or revoke-all / delete-account) and ignored its failure.
    public var signOut: @MainActor @Sendable (_ notice: String?) async -> Void
    /// Keeps the open store's pages in place while a page may take the store away under itself: the account deletion
    /// flow deletes stores and hands them over, and the server ends the store's realtime session for either. While
    /// held (`true`), AppFeature puts off the account re-read such an event asks for; a lost session (401) still
    /// signs out. Release it (`false`) when the page is left: returns whether a re-read was put off, which the
    /// caller then makes with `reloadAccount()`.
    public var holdStore: @MainActor @Sendable (_ isHeld: Bool) -> Bool

    public init(
        reloadAccount: @escaping @MainActor @Sendable () async -> MeResponse?,
        switchStore: @escaping @MainActor @Sendable (_ storeID: String) async -> Void,
        signOut: @escaping @MainActor @Sendable (_ notice: String?) async -> Void,
        holdStore: @escaping @MainActor @Sendable (_ isHeld: Bool) -> Bool = { _ in false },
    ) {
        self.reloadAccount = reloadAccount
        self.switchStore = switchStore
        self.signOut = signOut
        self.holdStore = holdStore
    }

    /// Does nothing; the default outside `AppFeature` (previews, snapshot tests).
    public static let noop = AppActions(reloadAccount: { nil }, switchStore: { _ in }, signOut: { _ in })
}

public extension EnvironmentValues {
    /// See `AppActions`.
    @Entry var appActions: AppActions = .noop
    /// The current store's realtime channel status, published by `AppFeature` for `SyncStatusView`.
    @Entry var realtimeStatus: RealtimeStatus = .connecting

    /// Device reachability for commands that need a network path.
    var isOffline: Bool { realtimeStatus == .offline }
}
