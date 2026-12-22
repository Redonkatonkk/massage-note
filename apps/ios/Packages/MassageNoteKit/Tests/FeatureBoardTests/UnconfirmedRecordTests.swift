@testable import FeatureBoard
import Foundation
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import MNTestSupport
import Testing

/// Quick records without a confirmed result: 日结 waits for them, and their 重试 stays in reach whatever happens to their
/// row (the page-wide `WorkRecordSaveStatus` of work-record-save-provider.tsx) until the write has a definite end.
@MainActor
struct UnconfirmedRecordTests {
    private var sixty: ServicePriceOption { SampleData.catalog.serviceItems[0].priceOptions[0] }

    @Test func `the closing waits for the day's quick records without a confirmed result`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.networkDown])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        // Still on its way: nothing to do but wait.
        model.openClosing()
        #expect(model.route == nil)
        #expect(harness.toast?.message == tr("请先等待当天记工的保存结果确认"))
        #expect(harness.toast?.undo == nil)
        await model.lastQuickWrite?.value
        #expect(model.saving.first?.isUncertain == true)
        model.openClosing()
        #expect(model.route == nil)
        #expect(harness.toast?.message == tr("%@ 有一笔记工的保存结果未确认，请重试后再日结", "Mei Lin"))

        // The day was closed on another device: 取消日结 stays reachable.
        var closed = SampleData.board
        closed.isClosed = true
        model.replaceBoard(closed)
        model.openClosing()
        #expect(model.route == .closing(SampleData.businessDate))

        model.route = nil
        model.replaceBoard(SampleData.board)
        model.retrySaving(quick.key.rawValue)
        await model.lastQuickWrite?.value
        #expect(!model.hasPendingDayWrites)
        model.openClosing()
        #expect(model.route == .closing(SampleData.businessDate))
    }

    @Test(arguments: [true, false])
    func `an unconfirmed quick record of a row that is gone can still be retried`(removed: Bool) async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.networkDown])
        let model = harness.model
        let row = SampleData.board.rows[1]
        model.openQuickRecord(for: row)
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        await model.lastQuickWrite?.value
        #expect(model.savingWithoutRow.isEmpty)

        // A row without real records is removed from the board instead of hidden.
        harness.server.rowUpdate.withValue { $0.removed = removed }
        harness.server.boards.withValue { boards in
            if removed {
                _ = boards[SampleData.businessDate]?.rows.remove(at: 1)
            } else {
                boards[SampleData.businessDate]?.rows[1].isHidden = true
            }
        }
        await model.setHidden(row, true)
        #expect(!model.rowDisplays.contains { $0.row.membershipId == row.membershipId })
        #expect(model.savingWithoutRow.map(\.id) == [quick.key.rawValue])
        #expect(model.savingWithoutRow.map(model.employeeName(of:)) == ["Anna Chen"])

        model.openClosing()
        #expect(model.route == nil)
        #expect(harness.toast?.message == tr("%@ 有一笔记工的保存结果未确认，请重试后再日结", "Anna Chen"))
        await harness.tapToastAction()
        await model.lastQuickWrite?.value
        let sent = harness.server.quickRecords.value
        try #require(sent.count == 2)
        #expect(sent[0].input == sent[1].input && sent[0].key == sent[1].key)
        #expect(model.savingWithoutRow.isEmpty)
        model.openClosing()
        #expect(model.route == .closing(SampleData.businessDate))
    }

    @Test func `an employee taken off the board keeps the retry of an unconfirmed record`() async throws {
        let harness = try await BoardHarness.started(membership: BoardHarness.employee, board: SampleData.employeeBoard)
        harness.server.failures.setValue([.networkDown])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.employeeDisplay.row))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        await model.lastQuickWrite?.value
        var board = SampleData.employeeBoard
        board.rows.removeAll { $0.membershipId == SampleData.ID.mei }
        model.replaceBoard(board)
        #expect(model.employeeDisplay.row == nil && model.employeeDisplay.showsRecords)
        #expect(model.employeeDisplay.saving.map(\.isUncertain) == [true])
        model.retrySaving(quick.key.rawValue)
        await model.lastQuickWrite?.value
        #expect(model.saving.isEmpty)
    }

    /// The server answers so only for a key whose write it ran, 24 hours or more ago (command-transaction.ts).
    @Test func `a retry with an expired key ends as saved once the board was read`() async throws {
        let harness = try await BoardHarness.started()
        let expired = AppError.refused(BoardModel.expiredKeyCode, kind: .conflict)
        harness.server.failures.setValue([.networkDown, expired, expired])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        await model.lastQuickWrite?.value

        // Without a fresh board nothing on screen could show the record: it stays unconfirmed.
        harness.server.readFailures.setValue([.networkDown])
        model.retrySaving(quick.key.rawValue)
        await model.lastQuickWrite?.value
        #expect(model.saving.map(\.isUncertain) == [true])
        #expect(harness.toast?.undo != nil)

        try await harness.cacheMonth()
        harness.server.boardReads.setValue([])
        model.retrySaving(quick.key.rawValue)
        await model.lastQuickWrite?.value
        #expect(model.saving.isEmpty && model.submissions.isEmpty)
        #expect(harness.server.boardReads.value == [SampleData.businessDate])
        #expect(harness.cachedMonth == nil)
        #expect(harness.toast?.message == tr("%@ 的这笔记工之前已保存，请先在看板核对", "Mei Lin"))
        // Nothing is entered again, and 日结 is free.
        #expect(model.sheet == nil && Set(harness.server.quickRecords.value.map(\.key)).count == 1)
        model.openClosing()
        #expect(model.route == .closing(SampleData.businessDate))
    }

    @Test func `the closing does not wait for a quick record of another day`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.networkDown])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        await model.lastQuickWrite?.value
        let yesterday = SampleData.businessDate.adding(days: -1)
        await model.select(yesterday)
        model.openClosing()
        #expect(model.route == .closing(yesterday))
    }
}
