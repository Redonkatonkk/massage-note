@testable import AppFeature
import Dependencies
import Foundation
import MNAPI
import MNAuth
import MNCore
import MNModels
import MNNetworking
import MNRealtime
import MNSession
import MNTestSupport

/// One scripted `GET /me` answer.
enum MeAnswer: Sendable {
    case account(MeResponse)
    case failure(AppError)
}

/// The realtime channel as AppFeature sees it: records `start` and `stop`, lets the test send `events()` and
/// `changes()`.
final class RealtimeSpy: Sendable {
    struct Start: Equatable, Sendable {
        var storeID: String
        var revision: Int?
    }

    let starts = LockIsolated<[Start]>([])
    let stops = LockIsolated(0)
    let events: AsyncStream<RealtimeEvent>
    let eventSink: AsyncStream<RealtimeEvent>.Continuation
    private let changeSinks = LockIsolated<[AsyncStream<StoreChange>.Continuation]>([])

    init() {
        let (stream, continuation) = AsyncStream<RealtimeEvent>.makeStream()
        events = stream
        eventSink = continuation
    }

    var client: RealtimeClient {
        let (starts, stops, events, changeSinks) = (starts, stops, events, changeSinks)
        return RealtimeClient(
            start: { storeID, revision in starts.withValue { $0.append(Start(storeID: storeID, revision: revision)) } },
            stop: { stops.withValue { $0 += 1 } },
            status: { AsyncStream { $0.yield(.synced) } },
            changes: { AsyncStream { sink in changeSinks.withValue { $0.append(sink) } } },
            noteRevision: { _ in },
            events: { events },
        )
    }

    /// Sends a change to everyone who listens to `changes()`.
    func send(_ change: StoreChange) {
        for sink in changeSinks.value {
            sink.yield(change)
        }
    }
}

/// An `AppModel` over fakes: a keychain session, scripted `GET /me` answers, the sample store's opening reads
/// (revision 12), an in-memory last store and first-launch flag, a realtime spy, its own `NetworkEvents`, a device
/// clock the test moves, a scripted current business day and system day-change signs the test sends.
final class AppHarness {
    nonisolated static let validSession = StoredSession(
        token: "test-token",
        expiresAt: SampleData.serverTime.addingTimeInterval(14 * 86400),
        isDevelopment: false,
    )

    let session: LockIsolated<StoredSession?>
    let localSignOuts = LockIsolated(0)
    /// One entry per clearing of Safari's website data: how many local sign-outs had run by then.
    let websiteDataClears = LockIsolated<[Int]>([])
    let meAnswers: LockIsolated<[MeAnswer]>
    let meCalls = LockIsolated(0)
    let firstLaunch: LockIsolated<Bool>
    let lastStoreID: LockIsolated<String?>
    let openingFails = LockIsolated(false)
    /// `GET …/members` answers 403, as for a membership that may no longer read them.
    let membersRefused = LockIsolated(false)
    let signOutKeys = LockIsolated<[IdempotencyKey]>([])
    /// The device's clock (`\.date`).
    let now = LockIsolated(SampleData.serverTime)
    /// What `GET …/business-days/current` answers, and how often it was read.
    let currentDay = LockIsolated(SampleData.currentBusinessDay)
    let currentDayCalls = LockIsolated(0)
    let realtime = RealtimeSpy()
    let networkEvents = NetworkEvents()
    /// Sends a system day-change sign (`DayChangeSignal`) to a running `model.run()`.
    let daySignal: AsyncStream<Void>.Continuation
    let model: AppModel

    init(
        session: StoredSession? = AppHarness.validSession,
        me: [MeAnswer] = [.account(SampleData.ownerMe)],
        lastStoreID: String? = nil,
        firstLaunch: Bool = false,
        clock: any Clock<Duration> = TestClock<Duration>(),
    ) {
        self.session = LockIsolated(session)
        meAnswers = LockIsolated(me)
        self.firstLaunch = LockIsolated(firstLaunch)
        self.lastStoreID = LockIsolated(lastStoreID)
        let (sessionValue, signOuts, answers, calls, first, saved, fails) = (
            self.session, localSignOuts, meAnswers, meCalls, self.firstLaunch, self.lastStoreID, openingFails,
        )
        let (realtimeClient, networkEvents) = (realtime.client, networkEvents)
        let (now, day, dayCalls, dataClears) = (now, currentDay, currentDayCalls, websiteDataClears)
        let (membersRefused, signOutKeys, cedar) = (membersRefused, signOutKeys, Accounts.cedar.store)
        let (daySigns, daySignal) = AsyncStream<Void>.makeStream()
        self.daySignal = daySignal
        model = withDependencies {
            $0.authSession = AuthSession(
                currentSession: { sessionValue.value },
                store: { sessionValue.setValue($0) },
                signOutLocally: {
                    signOuts.withValue { $0 += 1 }
                    sessionValue.setValue(nil)
                },
            )
            $0.accountClient.me = {
                calls.withValue { $0 += 1 }
                // The last answer repeats.
                let answer = answers.withValue { queue -> MeAnswer? in
                    if queue.count > 1 { return queue.removeFirst() }
                    return queue.first
                }
                switch answer {
                case let .account(me): return me
                case let .failure(error): throw error
                case nil: throw AppError(kind: .unknown, code: "NO_SCRIPTED_ANSWER")
                }
            }
            $0.accountClient.signOut = { key in
                signOutKeys.withValue { $0.append(key) }
                throw AppError(kind: .forbidden, code: "ACCOUNT_DISABLED")
            }
            $0.installMarker = InstallMarker(isFirstLaunch: { first.value }, markLaunched: { first.setValue(false) })
            $0.lastStore = LastStore(load: { saved.value }, save: { saved.setValue($0) })
            $0.networkEvents = networkEvents
            $0.realtimeClient = realtimeClient
            $0.networkReachability = .alwaysOnline
            $0.boardClient.currentDay = { _ in
                dayCalls.withValue { $0 += 1 }
                if fails.value { throw AppError(kind: .network, code: AppError.Code.network) }
                return APIResponse(body: day.value, storeRevision: 12)
            }
            $0.boardClient.board = { _, _ in
                APIResponse(body: SampleData.board, storeRevision: 12, weeklyDispatchSettled: true)
            }
            $0.storeClient.details = { storeID in
                var details = SampleData.storeDetails
                if storeID == cedar.id { details.name = cedar.name }
                return APIResponse(body: details, storeRevision: 12)
            }
            $0.storeClient.catalog = { _ in APIResponse(body: SampleData.catalog, storeRevision: 12) }
            $0.storeClient.members = { _ in
                if membersRefused.value { throw AppError(kind: .forbidden, code: "FORBIDDEN") }
                return APIResponse(body: SampleData.members, storeRevision: 12)
            }
            $0.date = DateGenerator { now.value }
            $0.dayChangeSignal = DayChangeSignal { daySigns }
            $0.safariWebsiteData = SafariWebsiteData { dataClears.withValue { $0.append(signOuts.value) } }
            $0.boardClient.openWorkDates = { _, _, _ in OpenWorkDatesResponse() }
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.uuid = .incrementing
            $0.continuousClock = clock
        } operation: {
            AppModel()
        }
    }

    /// The open store, when the model is `ready`.
    var context: StoreContext? {
        model.currentContext
    }

    /// Launches and waits for the opening reads of the store it opened, if any.
    func launchAndOpen() async {
        await model.launch()
        await model.storeOpening?.value
    }

    /// Waits for the realtime connects and disconnects queued so far.
    func settleRealtime() async {
        await model.realtimeOperation?.value
    }

    /// Waits for a running quiet account read (`AppModel.checkAccount()`).
    func settleAccountCheck() async {
        await model.accountCheck?.value
    }

    /// Waits for a running business-day check (`AppModel.checkBusinessDay()`).
    func settleDayCheck() async {
        await model.dayCheck?.value
    }
}

/// Test-only shapes of the sample account.
enum Accounts {
    static let willow = SampleData.ownerMe.memberships[0]
    static let cedar = MembershipSummary(
        id: "7b000000-0000-4000-8000-000000000011",
        role: .manager,
        displayName: "Helen",
        isServiceProvider: false,
        store: StoreSummary(
            id: "7a000000-0000-4000-8000-000000000002",
            storeCode: "418204",
            name: "Cedar Spa",
            timezone: SampleData.timezone,
            businessCutoffLocal: "22:00",
            status: "ACTIVE",
        ),
    )

    /// The sample store with another role there.
    static func willow(as role: StoreRole) -> MembershipSummary {
        var membership = willow
        membership.role = role
        return membership
    }

    /// Cedar Spa with another role there.
    static func cedar(as role: StoreRole) -> MembershipSummary {
        var membership = cedar
        membership.role = role
        return membership
    }

    /// Helen's `/me` with these memberships.
    static func me(_ memberships: [MembershipSummary], needsProfile: Bool = false) -> MeResponse {
        var me = SampleData.ownerMe
        me.memberships = memberships
        me.needsProfile = needsProfile
        return me
    }
}

/// A phase as text, for `#expect`.
func describe(_ phase: AppPhase) -> String {
    switch phase {
    case .launching: "launching"
    case .signedOut: "signedOut"
    case .loadingAccount: "loadingAccount"
    case .needsProfile: "needsProfile"
    case .noStore: "noStore"
    case let .ready(context): "ready(\(context.membership.store.name))"
    case .upgradeRequired: "upgradeRequired"
    case let .failed(error): "failed(\(error.code))"
    }
}

/// Polls `condition` on the main actor until it holds or `timeout` passes, with real sleeps (the model's clock is
/// a test clock). The timeout only bounds a failure; it is long because the test host can stand still for seconds while
/// other builds run.
func eventually(timeout: Duration = .seconds(30), _ condition: () -> Bool) async -> Bool {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while !condition() {
        guard clock.now < deadline else { return false }
        try? await clock.sleep(for: .milliseconds(5))
    }
    return true
}
