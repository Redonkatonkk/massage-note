import Foundation
import MNCore
import MNModels
import MNSession
import MNStrings

/// Launch, `GET /me`, routing between phases, store switches and sign-out (tech spec 9.1, 4.7, 4.8, 7.5).
extension AppModel {
    /// Tech spec 9.1 steps 1–2. A fresh install first forgets a keychain session the previous installation left
    /// (`InstallMarker`); no session → `signedOut`; otherwise `GET /me`.
    func launch() async {
        phase = .launching
        if installMarker.isFirstLaunch() {
            await authSession.signOutLocally()
            installMarker.markLaunched()
        }
        guard await authSession.currentSession() != nil else {
            phase = .signedOut
            return
        }
        await loadAccount()
    }

    /// `GET /me` behind the loading screen (launch, after a sign-in, Retry). 401 → `signedOut`, 426 → the upgrade
    /// gate, any other failure → `failed`.
    @discardableResult
    func loadAccount(preferring storeID: String? = nil) async -> MeResponse? {
        let generation = nextAccountGeneration()
        retire(currentContext)
        phase = .loadingAccount
        updateRealtime()
        return await readAndRoute(generation, preferring: storeID, quietly: false)
    }

    /// The failed screen's Retry.
    func retryAccount() async {
        await loadAccount()
    }

    /// `AppActions.reloadAccount`. From the needs-profile, no-store and store phases the current screen stays while
    /// `GET /me` runs, and a store that is still a membership stays open; a failure is a toast. From the other phases
    /// (after a sign-in) it is `loadAccount()`. Without a session there is nothing to read: a page that asks while it
    /// is taken down by a sign-out must not cover the sign-in page with the loading screen.
    func reloadAccount(preferring storeID: String? = nil) async -> MeResponse? {
        switch phase {
        case .upgradeRequired:
            nil
        case .signedOut:
            await hasSignedIn() ? loadAccount(preferring: storeID) : nil
        case .launching, .loadingAccount, .failed:
            await loadAccount(preferring: storeID)
        case .needsProfile, .noStore, .ready:
            await readAndRoute(nextAccountGeneration(), preferring: storeID, quietly: true)
        }
    }

    /// Whether the sign-in page has just stored a session, rather than a sign-out still running or done.
    private func hasSignedIn() async -> Bool {
        guard !isEndingSession, await authSession.currentSession() != nil else { return false }
        if case .signedOut = phase { return true }
        return false
    }

    /// The failed screen's `退出账号`: without it an account the server refuses for good keeps everybody else out of
    /// this phone. `DELETE /auth/session` as every sign-out, its failure ignored, then the local sign-out.
    func signOutFailedAccount() async {
        guard case .failed = phase else { return }
        _ = try? await accountClient.signOut(IdempotencyKey(uuid: uuid()))
        guard case .failed = phase else { return }
        await endSession(notice: nil)
    }

    /// `AppActions.switchStore`: opens a store of the account (saved as the last store by `open`). A store the open
    /// pages list opens at once with the membership they show, and `GET /me` then runs behind it (`checkAccount()`): the
    /// role there may have changed since the list was read. Any other store (just joined) waits for `GET /me` and opens
    /// when the account lists it.
    func switchStore(to storeID: String) async {
        switch phase {
        case .needsProfile, .noStore, .ready:
            break
        case .launching, .signedOut, .loadingAccount, .upgradeRequired, .failed:
            return
        }
        if let current = currentContext {
            guard current.storeID != storeID else { return }
            if let membership = current.memberships.first(where: { $0.store.id == storeID }) {
                open(membership, memberships: current.memberships)
                switchedFromStoreID = current.storeID
                checkAccount()
                return
            }
        }
        _ = await reloadAccount(preferring: storeID)
    }

    /// `AppActions.signOut`: the caller already sent `DELETE /auth/session` (or revoked every session, or deleted
    /// the account).
    func signOut(notice: String?) async {
        await endSession(notice: notice)
    }

    /// `AppActions.holdStore`. Releasing it answers whether a re-read was put off meanwhile.
    func holdStore(_ isHeld: Bool) -> Bool {
        isStoreHeld = isHeld
        defer { isReloadPutOff = false }
        return !isHeld && isReloadPutOff
    }

    /// `NetworkEvent.sessionExpired` or a 401 from `GET /me` (tech spec 4.8): the session cannot be renewed.
    func expireSession() async {
        switch phase {
        case .launching, .signedOut, .upgradeRequired:
            return
        case .loadingAccount, .needsProfile, .noStore, .ready, .failed:
            await endSession(notice: tr("登录已过期，请重新登录"))
        }
    }

    /// The upgrade gate (426 from any request or the realtime upgrade). The store is left; nothing else runs.
    func enterUpgradeGate() async {
        if case .upgradeRequired = phase { return }
        nextAccountGeneration()
        let context = currentContext
        phase = .upgradeRequired
        await leave(context)
    }

    /// Picks the phase for an account (tech spec 9.1 steps 3–5). `storeID` is a store to open when the account
    /// lists it (a switch to a store just joined), with a toast when it does not. Otherwise an open store that is still
    /// a membership stays open and takes the new list of stores, rebuilt only when the account's membership there changed
    /// (`needsRebuild`); a store that is gone is replaced with a toast: by the store it was just switched
    /// from, else by `LastStore.select`.
    func route(_ me: MeResponse, preferring storeID: String?) {
        let current = currentContext
        let switchedFrom = switchedFromStoreID
        switchedFromStoreID = nil
        if let storeID, !me.memberships.contains(where: { $0.store.id == storeID }) {
            toasts.show(tr("你已不是这家店的成员"))
        }
        if me.needsProfile {
            retire(current)
            phase = .needsProfile(me)
        } else if me.memberships.isEmpty {
            retire(current)
            phase = .noStore(me)
            if let current { showLeft(current) }
        } else if let storeID, storeID != current?.storeID,
                  let membership = me.memberships.first(where: { $0.store.id == storeID }) {
            open(membership, memberships: me.memberships)
        } else if let current, let membership = me.memberships.first(where: { $0.store.id == current.storeID }) {
            if Self.needsRebuild(current.membership, membership) {
                open(membership, memberships: me.memberships)
            } else {
                current.updateMemberships(me.memberships)
            }
        } else if let membership = me.memberships.first(where: { $0.store.id == switchedFrom })
            ?? lastStore.select(from: me.memberships) {
            if let current { showLeft(current) }
            open(membership, memberships: me.memberships)
        }
        updateRealtime()
    }

    /// Whether a membership changed in a way the open pages cannot follow: they tell the account's own records by the
    /// membership's id, the tabs and permissions depend on the role and the provider flag, and pages show the display
    /// name. Store fields are re-read by the pages.
    static func needsRebuild(_ old: MembershipSummary, _ new: MembershipSummary) -> Bool {
        old.id != new.id || old.role != new.role || old.isServiceProvider != new.isServiceProvider || old.displayName != new.displayName
    }

    /// Signs out locally: the screen switches first so no page of the store stays visible, then the realtime
    /// channel stops, the context closes, the keychain session and Firebase sign-in are cleared, and `notice` shows.
    /// Last goes the web login Safari may keep for this app (`SafariWebsiteData`), whichever way the session ended.
    func endSession(notice: String?) async {
        guard !isEndingSession else { return }
        isEndingSession = true
        nextAccountGeneration()
        let context = currentContext
        switchedFromStoreID = nil
        // The page that held the store goes with it.
        isStoreHeld = false
        isReloadPutOff = false
        phase = .signedOut
        await leave(context)
        await authSession.signOutLocally()
        isEndingSession = false
        if let notice { toasts.show(notice) }
        await safariWebsiteData.clear()
    }

    private func readAndRoute(_ generation: Int, preferring storeID: String?, quietly: Bool) async -> MeResponse? {
        do {
            let me = try await readAccount()
            if generation == accountGeneration { route(me, preferring: storeID) }
            return me
        } catch {
            guard generation == accountGeneration else { return nil }
            await accountReadFailed(AppError(error), quietly: quietly)
            return nil
        }
    }

    /// `GET /me` in a task this model owns: the caller is often a page that the result replaces, and its
    /// cancellation must not cancel the read.
    private func readAccount() async throws -> MeResponse {
        let accountClient = accountClient
        return try await Task { try await accountClient.me() }.value
    }

    private func accountReadFailed(_ error: AppError, quietly: Bool) async {
        switch error.kind {
        case .unauthorized:
            await expireSession()
        case .upgradeRequired:
            await enterUpgradeGate()
        default:
            if quietly {
                toasts.show(error)
                // The question stays open, unless the account itself is refused.
                if error.kind != .forbidden { reopenAccountCheck() }
            } else {
                phase = .failed(error)
            }
        }
    }

    private func showLeft(_ context: StoreContext) {
        toasts.show(tr("你已不是「%@」的成员", context.storeName))
    }
}
