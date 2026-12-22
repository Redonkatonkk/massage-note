@testable import FeatureClosing
import MNCore
import MNModels
@testable import MNSession
import MNTestSupport
import Testing

/// What the closing page takes from around it: the caller's board (record lines and the drawer balance), kept when that
/// board moves on to another day, and the member list, which decides whose row opens a statement.
struct ClosingBoardTests {
    private static let lines = [SampleData.ID.record(4): "Mei Lin · 5:00 PM 大身体"]
    private static let drawer = CashBalance(enabled: true, resetDate: BusinessDate(year: 2026, month: 12, day: 14), balanceCents: 48600)
    private static let board = ClosingBoardContext(recordLines: lines, cashBalance: drawer)

    /// The page open on its day's board, which has just moved to the next day.
    private func harnessAfterMidnight() async -> ClosingHarness {
        let harness = await ClosingHarness()
        harness.model.boardChanged(Self.board)
        await harness.model.appear()
        harness.model.boardChanged(nil)
        return harness
    }

    // MARK: Board

    @Test func `the record lines and the drawer stay when the board moves to another day`() async {
        let harness = await harnessAfterMidnight()
        #expect(harness.model.board == Self.board)
        // The new day reads every page again; this day's cash is the same.
        await harness.model.reload()
        #expect(harness.model.board == Self.board)
    }

    @Test func `a cash write drops the balance the board no longer updates, not the record lines`() async throws {
        let harness = await harnessAfterMidnight()
        try await harness.model.settle(#require(harness.model.cash.value?.rows.first))
        #expect(harness.model.board?.cashBalance == nil)
        #expect(harness.model.board?.recordLines == Self.lines)
    }

    @Test func `closing the day keeps the balance`() async {
        let harness = await ClosingHarness(preview: .clean)
        harness.model.boardChanged(Self.board)
        await harness.model.appear()
        harness.model.boardChanged(nil)
        await harness.model.close()
        #expect(await harness.writes.count == 1)
        #expect(harness.model.board == Self.board)
    }

    @Test func `cash that changed elsewhere drops the kept balance`() async {
        let harness = await harnessAfterMidnight()
        var cash = SampleData.cashSettlements
        cash.rows[0].cashServiceCents += 5000
        await harness.server.set(cash: .success(cash))
        await harness.model.reload()
        #expect(harness.model.board?.cashBalance == nil)
        #expect(harness.model.board?.recordLines == Self.lines)
    }

    @Test func `a conflict's newer row drops the kept balance even when the re-read fails`() async throws {
        let latest = try LatestCopy.meiCashRow()
        let harness = await harnessAfterMidnight()
        await harness.server.failNextWrite(with: .conflict("CASH_SETTLEMENT_VERSION_CONFLICT", latest: latest))
        await harness.server.set(cash: .failure(.networkDown))
        try await harness.model.settle(#require(harness.model.cash.value?.rows.first))
        #expect(harness.model.board?.cashBalance == nil)
    }

    @Test func `while the board shows the day its balance stays through a write and follows the board`() async throws {
        let harness = await ClosingHarness()
        harness.model.boardChanged(Self.board)
        await harness.model.appear()
        try await harness.model.settle(#require(harness.model.cash.value?.rows.first))
        #expect(harness.model.board == Self.board)
        var next = Self.board
        next.cashBalance?.balanceCents = 45600
        harness.model.boardChanged(next)
        #expect(harness.model.board == next)
    }

    // MARK: Statements

    @Test func `a row opens the member's statement unless the member has left`() async throws {
        let harness = await ClosingHarness()
        let row = SampleData.cashSettlements.rows[0]
        let route = ClosingMemberRoute(membershipID: SampleData.ID.mei, displayName: "Mei Lin", date: SampleData.businessDate)
        // The member list is not in yet.
        #expect(harness.context.members.isEmpty)
        #expect(harness.model.statementRoute(for: row) == route)

        harness.context.members = SampleData.members
        #expect(harness.model.statementRoute(for: row) == route)

        // Owners and managers also get the members who were removed.
        let index = try #require(harness.context.members.firstIndex { $0.id == SampleData.ID.mei })
        harness.context.members[index].status = "INACTIVE"
        #expect(harness.model.statementRoute(for: row) == nil)

        harness.context.members = SampleData.members.filter { $0.id != SampleData.ID.mei }
        #expect(harness.model.statementRoute(for: row) == nil)
    }
}
