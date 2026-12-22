import Dependencies
@testable import FeatureBoard
import FeatureRecordEditor
import Foundation
import MNAPI
import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import MNTestSupport
import SwiftUI
import Testing
import UIKit

/// `BoardModel` (tech spec 9.4, 8.4, 8.5, 9.1): reads and refresh scopes, the employee's privacy, row actions, the
/// 更多 menu and the editor's outcomes. Every request goes to `BoardServer`; nothing touches the network.
@MainActor
struct BoardModelTests {
    private let today = SampleData.businessDate

    // MARK: Reads

    @Test func `the first appearance reads the current day and the board with the weekly dispatch applied`() async throws {
        let harness = try await BoardHarness()
        await harness.model.start()
        #expect(harness.server.boardReads.value == [today])
        #expect(harness.server.applies.value == [today])
        #expect(harness.server.dayReads.value == 1)
        #expect(harness.model.board.value?.rows.count == 3)
        #expect(harness.model.title == tr("今日记工"))
        #expect(harness.model.lastBoardRead == BoardModel.LastBoardRead(date: today, revision: 40))
    }

    @Test func `the board of the opening read is shown without reading it again`() async throws {
        let harness = try await BoardHarness()
        await harness.context.load()
        harness.reset()
        await harness.model.start()
        #expect(harness.model.board.value?.businessDate == today)
        #expect(harness.server.boardReads.value.isEmpty && harness.server.dayReads.value == 0)
        #expect(harness.context.takeOpeningBoard() == nil)
    }

    @Test func `a change of another device on the viewed day reads the board once, without the current day`() async throws {
        let harness = try await BoardHarness.started()
        await harness.model.handle(.entity(type: "work_record", businessDate: today, revision: 90))
        await harness.model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value == [today])
        #expect(harness.server.applies.value.isEmpty)
        #expect(harness.server.storeDataReads.value == 0)
    }

    @Test func `a change the last read already shows reads nothing`() async throws {
        let harness = try await BoardHarness.started()
        await harness.model.handle(.entity(type: "work_record", businessDate: today, revision: 40))
        await harness.model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value.isEmpty)
    }

    @Test func `changes of other days and of lists the board does not show read nothing`() async throws {
        let harness = try await BoardHarness.started()
        await harness.model.handle(.entity(type: "work_record", businessDate: today.adding(days: 1), revision: 90))
        await harness.model.handle(.entity(type: "lost_customer", businessDate: today, revision: 91))
        await harness.model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value.isEmpty)
    }

    @Test func `a full change reads the day, the board with the weekly dispatch, and the store data`() async throws {
        let harness = try await BoardHarness.started()
        await harness.model.handle(.full)
        await harness.model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value == [today])
        #expect(harness.server.applies.value == [today])
        #expect(harness.server.dayReads.value == 1)
        #expect(harness.server.storeDataReads.value == 1)
    }

    @Test func `a failed read keeps the board on screen and still owes the full read`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        harness.server.readFailures.setValue([.networkDown])
        await model.reload()
        #expect(model.board.value?.rows.count == 3)
        #expect(model.board.error == .networkDown)
        #expect(model.fullReadPending && model.storeDataPending)
        harness.reset()
        // The next change, even a board-only one, reads everything that was owed.
        await model.handle(.entity(type: "work_record", businessDate: today, revision: 40))
        await model.refreshQueue?.settled()
        #expect(harness.server.applies.value == [today])
        #expect(harness.server.storeDataReads.value == 1)
        #expect(model.board.error == nil)
    }

    @Test func `another date is a full read; past dates never apply the weekly dispatch`() async throws {
        let harness = try await BoardHarness.started()
        let yesterday = today.adding(days: -1)
        await harness.model.select(yesterday)
        #expect(harness.server.boardReads.value == [yesterday])
        #expect(harness.server.applies.value.isEmpty)
        #expect(harness.model.board.value?.businessDate == yesterday)
        #expect(harness.model.title == tr("历史记工"))
        harness.reset()
        let tomorrow = today.adding(days: 1)
        await harness.model.select(tomorrow)
        #expect(harness.server.applies.value == [tomorrow])
        #expect(harness.model.title == tr("未来记工"))
        harness.reset()
        await harness.model.select(today)
        #expect(harness.model.requestedDate == nil)
        #expect(harness.model.board.value?.businessDate == today)
    }

    @Test func `a board action on a future day applies the weekly dispatch again`() async throws {
        let harness = try await BoardHarness.started()
        let tomorrow = today.adding(days: 1)
        await harness.model.select(tomorrow)
        harness.reset()
        await harness.model.reloadBoard()
        #expect(harness.server.applies.value == [tomorrow])
        harness.reset()
        await harness.model.requestRead()
        #expect(harness.server.applies.value.isEmpty)
    }

    // MARK: Employee privacy (tech spec 9.4)

    @Test func `an employee's layout holds only their own row, records and amounts`() async throws {
        let harness = try await BoardHarness.started(membership: BoardHarness.employee, board: SampleData.employeeBoard)
        let model = harness.model
        let display = model.employeeDisplay
        #expect(display.row?.membershipId == SampleData.ID.mei)
        #expect(display.records.allSatisfy { $0.employeeMembershipId == SampleData.ID.mei })
        #expect(display.records.map(\.id) == SampleData.meiRecords.reversed().map(\.id))
        #expect(display.pendingCount == 1)
        #expect(model.rowDisplays.isEmpty && model.hiddenRows.isEmpty)
        #expect(model.salesBoard?.rows.map(\.membershipId) == [SampleData.ID.mei])
        #expect(model.rankingText == nil && model.closingEntryTitle == nil && model.availableMembers.isEmpty)
        let shown = String(describing: display)
        for other in ["Anna Chen", "Grace Wu", SampleData.ID.anna, SampleData.ID.grace] {
            #expect(!shown.contains(other))
        }
        for record in SampleData.annaRecords + SampleData.graceRecords {
            #expect(!shown.contains(record.id))
        }
    }

    @Test func `an employee cannot open a future day and gets clock in before joining today's board`() async throws {
        var board = SampleData.employeeBoard
        board.rows.removeAll { $0.membershipId == SampleData.ID.mei }
        let harness = try await BoardHarness.started(membership: BoardHarness.employee, board: board)
        let model = harness.model
        await model.select(today.adding(days: 2))
        #expect(model.requestedDate == nil && model.selectedDate == today)
        #expect(harness.server.boardReads.value.allSatisfy { $0 == today })
        #expect(model.employeeDisplay.canClockIn && !model.employeeDisplay.canAdd)
        harness.reset()
        await model.clockIn()
        #expect(harness.server.writes.value == [.clockIn])
        #expect(harness.server.boardReads.value == [today])
        #expect(harness.toast?.message == tr("已上班，并加入今日表格"))
    }

    /// The web shows the closed banner to every role.
    @Test func `an employee is told that the day is closed, with and without a row of their own`() async throws {
        var board = SampleData.employeeBoard
        board.isClosed = true
        let harness = try await BoardHarness.started(membership: BoardHarness.employee, board: board)
        let model = harness.model
        #expect(model.employeeDisplay.isDayClosed && model.employeeDisplay.showsRecords)
        #expect(!model.employeeDisplay.canAdd && !model.employeeDisplay.canClockIn)

        // 已日结 stands alone: 你今天还没有上班 would ask for a 上班 that is not offered.
        board.rows.removeAll { $0.membershipId == SampleData.ID.mei }
        model.replaceBoard(board)
        #expect(model.employeeDisplay.isDayClosed && !model.employeeDisplay.canClockIn)
        #expect(model.employeeDisplay.emptyText == nil)
        let notice = UIHostingController(rootView: EmployeePage(model: model))
            .sizeThatFits(in: CGSize(width: 361, height: CGFloat.greatestFiniteMagnitude))
        #expect(notice.height >= MNSize.touch)

        board.isClosed = false
        model.replaceBoard(board)
        #expect(!model.employeeDisplay.isDayClosed && model.employeeDisplay.canClockIn)

        board.isClosed = true
        let yesterday = today.adding(days: -1)
        harness.server.boards.withValue { [board] in $0[yesterday] = board }
        await model.select(yesterday)
        #expect(model.employeeDisplay.isDayClosed)
        #expect(model.employeeDisplay.emptyText == tr("这个营业日没有你的记工"))
    }

    // MARK: Owner layout

    @Test func `rows keep the server's order with counts, totals and the closing entry`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        #expect(model.rowDisplays.map(\.row.membership.displayName) == ["Mei Lin", "Anna Chen", "Grace Wu"])
        #expect(model.rowDisplays.map(\.count) == [4, 3, 3])
        #expect(model.rowDisplays.allSatisfy { $0.showsTotals })
        #expect(model.rowDisplays.map(\.canMoveUp) == [false, true, true])
        #expect(model.rowDisplays.map(\.canMoveDown) == [true, true, false])
        #expect(model.pendingCount == 1)
        #expect(model.closingEntryTitle == tr("日结"))
        model.openClosing()
        #expect(model.route == .closing(today))
        model.openStatement(SampleData.board.rows[1])
        #expect(model.route == .memberStatement(membershipID: SampleData.ID.anna, displayName: "Anna Chen", date: today))
    }

    @Test func `the row of a member who left the store offers no statement`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        #expect(model.rowDisplays.allSatisfy { $0.opensStatement })
        harness.server.members.withValue { $0[2].status = "INACTIVE" }
        try await harness.context.refreshStoreData()
        #expect(model.rowDisplays.map(\.opensStatement) == [true, false, true])
        model.openStatement(SampleData.board.rows[1])
        #expect(model.route == nil)
        model.openStatement(SampleData.board.rows[2])
        #expect(model.route == .memberStatement(membershipID: SampleData.ID.grace, displayName: "Grace Wu", date: today))
    }

    /// The server records only for members who work in the store (`SERVICE_PROVIDER_NOT_FOUND`).
    @Test func `the row of a member who left the store offers no new record`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        #expect(model.rowDisplays.allSatisfy { $0.track.contains(.add) })
        harness.server.members.withValue { $0[2].status = "INACTIVE" }
        try await harness.context.refreshStoreData()
        #expect(model.rowDisplays.map { $0.track.contains(.add) } == [true, false, true])
        #expect(model.rowDisplays[1].track.count == SampleData.annaRecords.count)
        model.openQuickRecord(for: SampleData.board.rows[1])
        #expect(model.sheet == nil)
        model.openQuickRecord(for: SampleData.board.rows[2])
        #expect(model.sheet != nil)
    }

    @Test func `hiding a row sends its version, then reads the board`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let row = SampleData.board.rows[0]
        harness.server.boards.withValue { $0[today]?.rows[0].isHidden = true }
        await model.setHidden(row, true)
        #expect(harness.server.writes.value == [.hide(rowID: row.id, UpdateBoardRowInput(version: 3, isHidden: true))])
        #expect(model.hiddenRows.map(\.id) == [row.id])
        #expect(model.rowDisplays.count == 2)
        #expect(harness.server.boardReads.value.count == 1)
        #expect(harness.toast?.message == tr("已隐藏 %@", "Mei Lin"))
        harness.server.boards.withValue { $0[today]?.rows[0].isHidden = false }
        await model.setHidden(row, false)
        #expect(harness.toast?.message == tr("已恢复 %@", "Mei Lin"))
        #expect(model.hiddenRows.isEmpty)
    }

    @Test func `a row write's answer shows before the read: new versions, or the row gone`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let rows = SampleData.board.rows
        model.applyRowUpdate(
            UpdateBoardRowResponse(
                row: .init(id: rows[0].id, membershipId: SampleData.ID.mei, isHidden: true, version: 4),
                board: .init(id: SampleData.ID.board, version: 15),
                removed: false,
            ),
            date: today,
        )
        #expect(model.board.value?.version == 15)
        #expect(model.board.value?.rows[0].isHidden == true && model.board.value?.rows[0].version == 4)
        #expect(model.hiddenRows.map(\.id) == [rows[0].id])
        model.applyRowUpdate(
            UpdateBoardRowResponse(
                row: .init(id: rows[2].id, membershipId: SampleData.ID.grace, isHidden: true, version: 4),
                board: .init(id: SampleData.ID.board, version: 16),
                removed: true,
            ),
            date: today,
        )
        #expect(model.board.value?.rows.map(\.id) == [rows[0].id, rows[1].id])
        model.applyOrder([rows[1].id, rows[0].id], date: today)
        #expect(model.board.value?.rows.map(\.id) == [rows[1].id, rows[0].id])
        model.applyOrder([rows[0].id], date: today.adding(days: -1))
        #expect(model.board.value?.rows.count == 2)
    }

    @Test func `a row without real records is removed instead of hidden`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.rowUpdate.withValue { $0.removed = true }
        // The server no longer lists the row; the model already dropped it on the write's answer, before the read.
        harness.server.boards.withValue { _ = $0[SampleData.businessDate]?.rows.remove(at: 2) }
        let row = SampleData.board.rows[2]
        await harness.model.setHidden(row, true)
        #expect(harness.model.board.value?.rows.contains { $0.id == row.id } == false)
        #expect(harness.toast?.message == tr("已移除 %@ 的当天上班记录", "Grace Wu"))
    }

    @Test func `moving a row swaps it with its neighbor and sends the whole order with the board version`() async throws {
        let harness = try await BoardHarness.started()
        let rows = SampleData.board.rows
        await harness.model.move(rows[0], by: 1)
        #expect(harness.server.writes.value == [.reorder(ReorderBoardInput(version: 14, rowIds: [rows[1].id, rows[0].id, rows[2].id]))])
        #expect(harness.server.boardReads.value.count == 1)
    }

    @Test func `adding a member puts them on the board`() async throws {
        var board = SampleData.board
        board.rows.removeLast()
        let harness = try await BoardHarness.started(board: board)
        #expect(harness.model.availableMembers.map(\.id) == [SampleData.ID.grace])
        await harness.model.add(SampleData.members[3])
        #expect(harness.server.writes.value == [.add(AddBoardRowInput(membershipId: SampleData.ID.grace))])
        #expect(harness.server.boardReads.value.count == 1)
    }

    @Test func `a refused write shows its reason; a version conflict also reads the latest board`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.refused("BOARD_VERSION_CONFLICT", kind: .conflict, message: "已被其他设备修改")])
        await harness.model.move(SampleData.board.rows[1], by: -1)
        #expect(harness.toast?.message == "已被其他设备修改")
        #expect(harness.server.boardReads.value.count == 1)
        #expect(!harness.model.isWriting)
    }

    @Test func `ranking without a weekly dispatch opens it instead`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.refused(BoardModel.rankingSetupRequired, kind: .conflict)])
        await harness.model.rank()
        guard case .weeklyDispatch = harness.model.sheet else {
            Issue.record("weekly dispatch did not open")
            return
        }
        #expect(harness.toast == nil)
        #expect(harness.server.boardReads.value.isEmpty)
    }

    @Test func `copy puts the day's order on the pasteboard`() async throws {
        let harness = try await BoardHarness.started()
        var copied: String?
        harness.model.copyRanking { copied = $0 }
        let rows = SampleData.board.rows.map { DailyRankingRow(isHidden: $0.isHidden, displayName: $0.membership.displayName) }
        #expect(copied == dailyRankingText(businessDate: today, rows: rows))
        #expect(harness.toast?.message == tr("已复制"))
    }

    @Test func `a closed day offers cancelling the closing and no records`() async throws {
        var board = SampleData.board
        board.isClosed = true
        let harness = try await BoardHarness.started(board: board)
        #expect(harness.model.closingEntryTitle == tr("取消日结"))
        #expect(harness.model.rowDisplays.allSatisfy { !$0.track.contains(.add) && !$0.canMoveUp && !$0.canMoveDown })
        #expect(harness.model.rankTitle == nil)
        #expect(!harness.model.canAddRecord(to: board.rows[0]))
    }

    // MARK: Editor outcomes

    @Test func `a chip opens its record; the money area focuses the card fee`() async throws {
        let harness = try await BoardHarness.started()
        let record = SampleData.meiRecords[0]
        harness.model.openRecord(record, focus: .cardServiceFee)
        #expect(harness.model.editor == .existing(record, isDayClosed: false, focus: .cardServiceFee))
    }

    @Test func `detailed record opens the editor once the sheet has gone`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        model.openQuickRecord(for: SampleData.board.rows[0])
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.openDetailed()
        #expect(model.sheet == nil && model.editor == nil)
        model.sheetDismissed()
        guard case let .new(seed) = model.editor else { Issue.record("no editor"); return }
        #expect(seed.employeeMembershipID == SampleData.ID.mei && seed.businessDate == today)
        #expect(harness.server.quickRecords.value.isEmpty)
    }

    @Test func `a deleted record leaves the board and its undo restores it`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let record = SampleData.meiRecords[0]
        model.finishEditor(.deleted(record))
        #expect(model.editor == nil)
        #expect(model.board.value?.rows[0].workRecords.contains { $0.id == record.id } == false)
        #expect(harness.toast?.message == tr("记工已删除"))
        await harness.tapToastAction()
        #expect(harness.server.restores.value == [record.id])
        #expect(harness.toast?.message == tr("删除已撤销"))
        #expect(model.board.value?.rows[0].workRecords.contains { $0.id == record.id } == true)
    }

    @Test func `a saved record shows at once and cancelling the closing pushes the closing page`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        var record = SampleData.annaRecords[0]
        record.id = "moved"
        record.employeeMembershipId = SampleData.ID.grace
        model.finishEditor(.saved(record))
        #expect(model.board.value?.rows[2].workRecords.contains { $0.id == "moved" } == true)
        #expect(await harness.eventually { harness.server.boardReads.value.count == 1 })
        model.finishEditor(.cancelClosingRequested(today))
        #expect(model.route == .closing(today))
    }
}

/// The employee's page below the header.
private struct EmployeePage: View {
    let model: BoardModel
    @Namespace private var zoom

    var body: some View {
        EmployeeBoardView(model: model, display: model.employeeDisplay, zoom: zoom)
    }
}
