import Dependencies
import Foundation
import MNAPI
import MNAuth
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// The app's root state (tech spec 4.7, 4.8, 9.1): the phase, the open store, the paused-service banner and the
/// realtime channel's lifecycle. `AppRootView` draws it and installs `actions` as `\.appActions`.
///
/// The work is split by topic: `AppModel+Account.swift` (launch, `GET /me`, routing, store switch, sign-out),
/// `AppModel+AccountCheck.swift` (the quiet re-read of the account behind the open pages), `AppModel+Realtime.swift`
/// (connect while the scene is active and online), `AppModel+Events.swift` (`NetworkEvents`,
/// `RealtimeClient.events()`, the paused banner), `AppModel+BusinessDay.swift` (a new day while the store is open).
@MainActor
@Observable
final class AppModel {
    /// The screen to show.
    var phase: AppPhase = .launching
    /// While the cloud database quota is used up (`NetworkEvent.servicePaused`): when it resumes. Nil hides the
    /// banner.
    var servicePause: Date?
    var channelStatus: RealtimeStatus = .connecting
    /// Reachability also applies before sign-in and after the store socket has stopped.
    var realtimeStatus: RealtimeStatus {
        guard isOnline else { return .offline }
        return channelStatus == .offline ? .connecting : channelStatus
    }

    /// The app's toasts. `AppRootView` applies `.toastHost(toasts)` once.
    let toasts = ToastCenter()
    /// What pages call through `\.appActions`.
    @ObservationIgnored private(set) var actions = AppActions.noop

    /// The store that was left for one the account has not confirmed yet (`switchStore`): where to go back to when
    /// `GET /me` no longer lists the new one. Nil again after the next account read.
    @ObservationIgnored var switchedFromStoreID: String?
    /// The open store's opening reads (`StoreContext.load()`), owned here so a page that goes away does not
    /// cancel them.
    @ObservationIgnored var storeOpening: Task<Void, Never>?
    /// The last realtime connect or disconnect; each one waits for the one before (`AppModel+Realtime.swift`).
    @ObservationIgnored var realtimeOperation: Task<Void, Never>?
    /// The context the realtime channel was last asked to serve; nil when it was asked to stop.
    @ObservationIgnored var realtimeTarget: StoreContext?
    @ObservationIgnored var isSceneActive = false
    var isOnline = true
    /// Removes the paused banner when the resume time passes.
    @ObservationIgnored var pauseExpiry: Task<Void, Never>?
    /// Bumped by every account read and every phase change that makes a read in flight stale.
    @ObservationIgnored var accountGeneration = 0
    /// A sign-out is running; a second one (event and failed read at once) does nothing.
    @ObservationIgnored var isEndingSession = false
    /// `AppActions.holdStore`: a page keeps the open store's pages in place, so events that would re-read the account
    /// and re-route only set `isReloadPutOff`.
    @ObservationIgnored var isStoreHeld = false
    @ObservationIgnored var isReloadPutOff = false
    /// The running quiet account read (`checkAccount()`); nil when none runs.
    @ObservationIgnored var accountCheck: Task<Void, Never>?
    /// The channel was stopped while the store stayed open, so it may have missed the `session.ended` of a changed
    /// membership: the next resync reads the account again.
    @ObservationIgnored var isAccountCheckDue = false
    /// The account was read for a refused store read of the open store: further refusals ask nothing.
    @ObservationIgnored var isRefusalAnswered = false
    /// The running `checkBusinessDay()` read; nil when none runs.
    @ObservationIgnored var dayCheck: Task<Void, Never>?

    @ObservationIgnored @Dependency(\.accountClient) var accountClient
    @ObservationIgnored @Dependency(\.authSession) var authSession
    @ObservationIgnored @Dependency(\.installMarker) var installMarker
    @ObservationIgnored @Dependency(\.lastStore) var lastStore
    @ObservationIgnored @Dependency(\.networkEvents) var networkEvents
    @ObservationIgnored @Dependency(\.networkReachability) var networkReachability
    @ObservationIgnored @Dependency(\.realtimeClient) var realtimeClient
    @ObservationIgnored @Dependency(\.dayChangeSignal) var dayChangeSignal
    @ObservationIgnored @Dependency(\.safariWebsiteData) var safariWebsiteData
    @ObservationIgnored @Dependency(\.date) var date
    @ObservationIgnored @Dependency(\.timeZone) var deviceTimeZone
    @ObservationIgnored @Dependency(\.uuid) var uuid
    @ObservationIgnored @Dependency(\.continuousClock) var clock

    init() {
        actions = AppActions(
            reloadAccount: { [weak self] in await self?.reloadAccount() },
            switchStore: { [weak self] storeID in await self?.switchStore(to: storeID) },
            signOut: { [weak self] notice in await self?.signOut(notice: notice) },
            holdStore: { [weak self] isHeld in self?.holdStore(isHeld) ?? false },
        )
    }

    /// The open store, when the phase is `ready`.
    var currentContext: StoreContext? {
        if case let .ready(context) = phase { context } else { nil }
    }

    /// Opens `membership` (tech spec 9.1 step 5, MNSession lifecycle): saves it as the last store, discards the
    /// previous context, creates a new one (the tab view's `.id` rebuilds every page), starts its opening reads and
    /// moves the realtime channel to it.
    func open(_ membership: MembershipSummary, memberships: [MembershipSummary]) {
        retire(currentContext)
        lastStore.save(membership.store.id)
        let context = withDependencies(from: self) {
            StoreContext(membership: membership, memberships: memberships)
        }
        context.onAccessRefused = { [weak self, weak context] in
            guard let self, let context else { return }
            accessWasRefused(in: context)
        }
        isAccountCheckDue = !wantsRealtime
        isRefusalAnswered = false
        phase = .ready(context)
        startOpening(context)
        updateRealtime()
    }

    /// Runs the open store's opening reads again (the opening screen's Retry). When they are refused once more, the
    /// account is read once more.
    func retryStoreOpening() async {
        guard let context = currentContext else { return }
        isRefusalAnswered = false
        startOpening(context)
        await storeOpening?.value
    }

    func startOpening(_ context: StoreContext) {
        storeOpening?.cancel()
        storeOpening = Task { await context.load() }
    }

    /// Discards a context that is no longer shown: cancels its opening reads and ends its change streams. The
    /// channel is moved or stopped by `updateRealtime()`.
    func retire(_ context: StoreContext?) {
        guard let context else { return }
        storeOpening?.cancel()
        storeOpening = nil
        context.close()
    }

    /// Ends a context for good (sign-out, upgrade gate): stops the realtime channel, then closes the context
    /// (MNSession lifecycle step 4).
    func leave(_ context: StoreContext?) async {
        guard let context else { return }
        storeOpening?.cancel()
        storeOpening = nil
        realtimeTarget = nil
        await enqueueRealtime { await context.disconnectRealtime() }.value
        context.close()
    }

    @discardableResult
    func nextAccountGeneration() -> Int {
        cancelAccountCheck()
        accountGeneration += 1
        return accountGeneration
    }
}
