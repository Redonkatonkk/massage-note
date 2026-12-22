import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNRealtime
@testable import MNSession
import MNTestSupport
import Testing

/// Holds the opening board read until `open()`, so a change can arrive while the opening reads run.
private actor Gate {
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private var isOpen = false

    func wait() async {
        guard !isOpen else { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func open() {
        isOpen = true
        for waiter in waiters {
            waiter.resume()
        }
        waiters = []
    }
}

/// A `StoreContext` for SampleData's owner on SampleData's business date. Every response carries store revision
/// 12; the board read waits for `gate` and fails while `boardFailures` is above zero. The realtime channel is a
/// stream the test feeds.
@MainActor
private struct OpeningHarness {
    let context: StoreContext
    let gate = Gate()
    let boardReads = LockIsolated(0)
    let boardFailures = LockIsolated(0)
    let storeDataReads = LockIsolated(0)
    let starts = LockIsolated<[Int?]>([])
    let notedRevisions = LockIsolated<[Int]>([])
    let channel: AsyncStream<StoreChange>.Continuation

    nonisolated static let revision = 12

    init() {
        let (changes, channel) = AsyncStream<StoreChange>.makeStream()
        let gate = gate
        let boardReads = boardReads
        let boardFailures = boardFailures
        let storeDataReads = storeDataReads
        let starts = starts
        let notedRevisions = notedRevisions
        let membership = SampleData.ownerMe.memberships[0]
        context = withDependencies {
            $0.date = .constant(SampleData.serverTime)
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.uuid = .incrementing
            $0.continuousClock = NoWaitClock()
            $0.boardClient.currentDay = { _ in
                APIResponse(body: SampleData.currentBusinessDay, storeRevision: Self.revision)
            }
            $0.boardClient.board = { _, date in
                boardReads.withValue { $0 += 1 }
                await gate.wait()
                let fails = boardFailures.withValue { count in
                    defer { count = max(0, count - 1) }
                    return count > 0
                }
                if fails { throw URLError(.notConnectedToInternet) }
                var board = SampleData.board
                board.businessDate = date
                return APIResponse(body: board, storeRevision: Self.revision, weeklyDispatchSettled: true)
            }
            $0.storeClient.catalog = { _ in
                storeDataReads.withValue { $0 += 1 }
                return APIResponse(body: SampleData.catalog, storeRevision: Self.revision)
            }
            $0.storeClient.details = { _ in APIResponse(body: SampleData.storeDetails, storeRevision: Self.revision) }
            $0.storeClient.members = { _ in APIResponse(body: SampleData.members, storeRevision: Self.revision) }
            $0.realtimeClient = RealtimeClient(
                start: { _, revision in starts.withValue { $0.append(revision) } },
                stop: {},
                status: { AsyncStream { $0.finish() } },
                changes: { changes },
                noteRevision: { revision in notedRevisions.withValue { $0.append(revision) } },
                events: { AsyncStream { $0.finish() } },
            )
        } operation: {
            StoreContext(membership: membership, memberships: [membership])
        }
        self.channel = channel
    }

    /// Starts the opening reads and returns once the board read waits at the gate.
    func startLoading() async -> Task<Void, Never> {
        let context = context
        let loading = Task { await context.load() }
        await eventually { boardReads.value > 0 }
        return loading
    }

    /// The opening reads, start to end, with the gate open.
    func loadOpen() async {
        await gate.open()
        await context.load()
    }

    /// A work record of the board's date committed at `revision`.
    static func record(revision: Int) -> StoreChange {
        .entity(type: "work_record", businessDate: SampleData.businessDate, revision: revision)
    }
}

/// Polls `condition` (bounded) for work started in the background.
@MainActor
private func eventually(_ condition: () -> Bool) async {
    for _ in 0 ..< 2000 where !condition() {
        try? await Task.sleep(for: .milliseconds(5))
    }
}

/// `StoreContext.takeOpeningBoard()` and the changes delivered before the board page listens (tech spec 9.1, 8.4).
@Suite("Opening board and missed changes")
struct OpeningBoardTests {
    @Test func `an untouched opening board is handed out once`() async {
        let harness = OpeningHarness()
        await harness.loadOpen()

        #expect(harness.context.takeOpeningBoard()?.revision == OpeningHarness.revision)
        #expect(harness.context.takeOpeningBoard() == nil)
        #expect(harness.context.storeDataRefresh == nil)
    }

    /// The reviewed scenario: the opening reads outlast the 10-second baseline wait, the channel starts without a
    /// revision, and its first frame (a resync) reaches a bus no page listens to yet.
    @Test func `a resync while slow opening reads run makes the board page read again with the store data`() async {
        let harness = OpeningHarness()
        let context = harness.context
        let probe = context.changeBus.changes()
        let loading = await harness.startLoading()

        await context.connectRealtime()
        #expect(harness.starts.value == [nil])
        harness.channel.yield(.full)
        for await change in probe {
            #expect(change == .full)
            break
        }
        await harness.gate.open()
        await loading.value

        #expect(context.status.value != nil)
        #expect(harness.storeDataReads.value == 1)
        #expect(context.takeOpeningBoard() == nil)
        await context.storeDataRefresh?.value
        #expect(harness.storeDataReads.value == 2)
        await eventually { harness.notedRevisions.value == [OpeningHarness.revision] }
        #expect(harness.notedRevisions.value == [OpeningHarness.revision])
        context.close()
    }

    @Test func `a newer record after the opening reads but before the board page takes them makes it read`() async {
        let harness = OpeningHarness()
        await harness.loadOpen()

        harness.context.changeBus.publish(OpeningHarness.record(revision: OpeningHarness.revision + 1))

        #expect(harness.context.takeOpeningBoard() == nil)
        // A board-scope change: the board page's own read covers it; the store data stays.
        #expect(harness.context.storeDataRefresh == nil)
    }

    @Test func `a record the opening board already includes keeps it`() async {
        let harness = OpeningHarness()
        let loading = await harness.startLoading()
        harness.context.changeBus.publish(OpeningHarness.record(revision: OpeningHarness.revision))
        await harness.gate.open()
        await loading.value

        #expect(harness.context.takeOpeningBoard()?.revision == OpeningHarness.revision)
    }

    @Test func `changes no board reads keep the opening board`() async {
        let harness = OpeningHarness()
        let loading = await harness.startLoading()
        harness.context.changeBus.publish(.entity(type: "lost_customer", businessDate: SampleData.businessDate, revision: 40))
        harness.context.changeBus.publish(.entity(
            type: "work_record",
            businessDate: SampleData.businessDate.adding(days: 3),
            revision: 41,
        ))
        await harness.gate.open()
        await loading.value

        #expect(harness.context.takeOpeningBoard()?.revision == OpeningHarness.revision)
        #expect(harness.context.storeDataRefresh == nil)
    }

    @Test func `a change during a failed attempt does not mark the retried opening as stale`() async {
        let harness = OpeningHarness()
        harness.boardFailures.setValue(1)
        let failing = await harness.startLoading()
        harness.context.changeBus.publish(.full)
        await harness.gate.open()
        await failing.value
        #expect(harness.context.status.error != nil)
        // Between attempts nothing is collected either.
        harness.context.changeBus.publish(.full)

        await harness.context.load()

        #expect(harness.context.status.value != nil)
        #expect(harness.context.takeOpeningBoard()?.revision == OpeningHarness.revision)
        #expect(harness.context.storeDataRefresh == nil)
    }

    @Test func `a burst of more than 100 changes folds into one full refresh`() async {
        let harness = OpeningHarness()
        let loading = await harness.startLoading()
        for _ in 0 ... 100 {
            harness.context.changeBus.publish(OpeningHarness.record(revision: OpeningHarness.revision))
        }
        #expect(harness.context.openingMissed == [.full])
        await harness.gate.open()
        await loading.value

        #expect(harness.context.takeOpeningBoard() == nil)
        await harness.context.storeDataRefresh?.value
        #expect(harness.storeDataReads.value == 2)
    }
}
