import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNRealtime
import MNStrings
import MNTestSupport
import Testing

/// Who is looking at the store in the snapshot being drawn: the server answers the board and `/me` for that person.
nonisolated enum SnapshotViewer: Sendable {
    /// Helen, the owner.
    case owner
    /// Mei Lin, an employee.
    case employee
}

/// The API every snapshot page talks to: each read answers with `SampleData` (the mockup's Willow Massage on Friday
/// 2026-12-18 at 5:41 PM in New York, `SampleData.mockupTime`), the clock is fixed and timers never fire. Writes are
/// not set up, so a page that writes while it is drawn fails the test (`unimplemented`). Nothing reaches a network.
///
/// The pages make their own models when SwiftUI draws them, outside any `withDependencies` scope, so the values are
/// installed with `prepareDependencies` (`prepare()`), and the person looking is a global (`viewer`). The snapshot
/// suite is serialized, so one page is drawn at a time.
///
/// swift-dependencies keeps prepared values per Swift Testing test, and code that runs outside the test's task (a
/// model SwiftUI makes in `onAppear`) reads the values kept for no test. So `prepare()` installs them once for no test
/// (from a thread without the test's task locals) and once in each test.
nonisolated enum SnapshotAPI {
    static let viewer = LockIsolated(SnapshotViewer.owner)
    static let storeTimeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
    private static let preparedTests = LockIsolated(Set<String>())

    /// Installs the dependencies for the running test (and for code outside it) and the process time zone.
    static func prepare() {
        _ = preparedOutsideTests
        let test = Test.current.map { "\($0.id)" } ?? ""
        let isNew = preparedTests.withValue { $0.insert(test).inserted }
        if isNew {
            prepareDependencies(install)
        }
    }

    private static let preparedOutsideTests: Void = {
        NSTimeZone.default = storeTimeZone
        let done = DispatchSemaphore(value: 0)
        let thread = Thread {
            prepareDependencies(install)
            done.signal()
        }
        thread.start()
        done.wait()
    }()

    private static func install(_ values: inout DependencyValues) {
        values.date = .constant(SampleData.mockupTime)
        values.timeZone = storeTimeZone
        values.uuid = .incrementing
        values.continuousClock = FrozenClock()
        values.realtimeClient = .noop
        values.voiceCapture = .previewValue
        values.boardClient = boardClient
        values.storeClient = storeClient
        values.salesClient = salesClient
        values.closingClient = closingClient
        values.financeClient = financeClient
        values.assistantClient = assistantClient
        values.accountClient.me = {
            viewer.value == .owner ? SampleData.ownerMe : SampleData.employeeMe
        }
    }

    private static var boardClient: BoardClient {
        var client = BoardClient.testValue
        client.currentDay = { _ in
            var day = SampleData.currentBusinessDay
            day.serverTime = SampleData.mockupTime
            return APIResponse(body: day, storeRevision: 40)
        }
        client.board = { _, date in
            var board = viewer.value == .owner ? SampleData.board : SampleData.employeeBoard
            board.businessDate = date
            return APIResponse(body: board, storeRevision: 40, weeklyDispatchSettled: true)
        }
        client.openWorkDates = { _, _, _ in SampleData.openWorkDates }
        client.weeklyDispatch = { _, _ in try Fixture.decode(WeeklyDispatchConfig.self, "weekly-dispatch") }
        return client
    }

    private static var storeClient: StoreClient {
        var client = StoreClient.testValue
        client.details = { _ in APIResponse(body: SampleData.storeDetails, storeRevision: 40) }
        client.catalog = { _ in APIResponse(body: SampleData.catalog, storeRevision: 40) }
        client.members = { _ in APIResponse(body: SampleData.members, storeRevision: 40) }
        return client
    }

    private static var salesClient: SalesClient {
        var client = SalesClient.testValue
        client.lostCustomers = { _, _ in SampleData.lostCustomers }
        return client
    }

    private static var closingClient: ClosingClient {
        var client = ClosingClient.testValue
        client.preview = { _, _ in SampleData.closingPreview }
        client.cashSettlements = { _, _ in SampleData.cashSettlements }
        client.memberPreview = { _, _, _ in SampleData.meiEarnings }
        return client
    }

    private static var financeClient: FinanceClient {
        var client = FinanceClient.testValue
        client.analytics = { _, _ in SampleData.analytics }
        client.summary = { _, query in
            query.membershipIds == [SampleData.ID.mei] ? SampleData.meiMonthSummary : SampleData.monthSummary
        }
        return client
    }

    private static var assistantClient: AssistantClient {
        var client = AssistantClient.testValue
        client.conversations = { _ in SampleData.assistantConversations }
        client.open = { _, _, _ in AssistantConversationRef(id: SampleData.assistantConversationID) }
        client.select = { _, _, _ in AssistantConversationRef(id: SampleData.assistantConversationID) }
        client.history = { _, _, _ in SampleData.assistantHistory }
        return client
    }
}

/// A clock whose sleeps outlast any snapshot: the board's status clock and similar timers never fire, so nothing on
/// screen moves while it is drawn.
nonisolated struct FrozenClock: Clock {
    struct Instant: InstantProtocol {
        var offset: Duration

        func advanced(by duration: Duration) -> Instant {
            Instant(offset: offset + duration)
        }

        func duration(to other: Instant) -> Duration {
            other.offset - offset
        }

        static func < (lhs: Instant, rhs: Instant) -> Bool {
            lhs.offset < rhs.offset
        }
    }

    var now: Instant { Instant(offset: .zero) }
    var minimumResolution: Duration { .zero }

    func sleep(until _: Instant, tolerance _: Duration?) async throws {
        try await Task.sleep(for: .seconds(86400))
    }
}
