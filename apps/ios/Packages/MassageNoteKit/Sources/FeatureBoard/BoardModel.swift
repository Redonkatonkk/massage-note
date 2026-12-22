import Dependencies
import FeatureClosing
import FeatureRecordEditor
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// The 记工 tab (tech spec 9.4, design doc 5.1): one model for both layouts. Owners and managers get
/// `ManagerBoardView` (every row), everyone else `EmployeeBoardView` (`employeeDisplay`: their own row only).
///
/// Reads go through one `RefreshQueue` (`BoardModel+Loading.swift`), writes through `WriteOutcome`
/// (`BoardModel+Actions.swift`, `BoardModel+Records.swift`). Port of the board parts of
/// apps/web/app/massage-note-app.tsx and apps/web/app/today-board.tsx.
@MainActor
@Observable
final class BoardModel {
    /// The board read last applied: its date and the store revision its response carried.
    struct LastBoardRead: Equatable {
        var date: BusinessDate
        var revision: Int?
    }

    /// Sends an unconfirmed board write again: the same request with the same key.
    typealias Retry = @MainActor @Sendable () async -> Void

    let context: StoreContext
    let toasts: ToastCenter

    /// The board on screen.
    var board: Loadable<BoardResponse> = .idle
    /// When the board on screen was read, for the failure notice.
    var loadedAt: Date?
    /// The date asked for; nil follows the current business day (also across midnight).
    var requestedDate: BusinessDate?
    /// The date of the board read last applied.
    var shownDate: BusinessDate?
    /// The server's time for the status texts, moved every 15 seconds on today's board.
    var statusNow: Date
    /// Quick records being written, drawn as 正在保存… chips.
    var saving: [SavingRecord] = []
    var quickRecordArrival: QuickRecordArrival?
    /// A board action (hide, move, add, rank, clock in) is in flight; their buttons wait.
    var isWriting = false

    var sheet: BoardSheet?
    /// The record editor, full screen.
    var editor: RecordRoute?
    /// A page to push. `BoardScreen` appends it to the stack's `NavigationPath` and clears it: the path lives in the
    /// view because it is a SwiftUI type and `ClosingView` pushes pages of its own onto it.
    var route: BoardRoute?

    /// The month the calendar sheet shows, and its marks.
    var calendarMonth: BusinessDate
    var calendarMarks: OpenWorkDatesResponse?
    var calendarLoading = false

    @ObservationIgnored var refreshQueue: RefreshQueue?
    /// Bumped when the date changes or a write response is merged: a read started before is superseded.
    @ObservationIgnored var generation = 0
    /// The next read is a full one (applies the weekly dispatch where allowed).
    @ObservationIgnored var fullReadPending = false
    /// The next read also reads settings, catalog and members (a `.full` realtime scope, pull to refresh).
    @ObservationIgnored var storeDataPending = false
    /// The next read of a future date applies the weekly dispatch again (after a board action there).
    @ObservationIgnored var applyPending = false
    @ObservationIgnored var lastBoardRead: LastBoardRead?
    /// The editor to open once the quick-record sheet has gone (详细记工).
    @ObservationIgnored var editorAfterSheet: RecordRoute?
    /// The background write of the last quick record, for tests.
    @ObservationIgnored var lastQuickWrite: Task<Void, Never>?
    /// Quick records sent and not finished, by idempotency key: 重试 after an uncertain result sends the same one.
    @ObservationIgnored var submissions: [String: QuickRecordModel.Submission] = [:]
    /// Board writes sent again by 重试 that wait for the running one to end (`runWrite`).
    @ObservationIgnored var writeWaiters: [CheckedContinuation<Void, Never>] = []
    /// A 重试 of a board write waits or is being sent.
    @ObservationIgnored var isRetrying = false
    /// The 重试 of board writes that ended unconfirmed meanwhile, offered together after it (`offerRetry`).
    @ObservationIgnored var heldRetries: [Retry] = []
    /// The last 重试 of board writes that was tapped, for tests.
    @ObservationIgnored var lastRetry: Task<Void, Never>?
    @ObservationIgnored var observation: Task<Void, Never>?
    /// The board's stack is on screen (`appeared()` / `disappeared()`). Realtime changes read only then; while
    /// another tab or the record editor covers it they wait in `missed` and are read once on return.
    @ObservationIgnored var isOnScreen = false
    /// The changes heard while the stack was off screen.
    @ObservationIgnored var missed = MissedBoardChanges()

    @ObservationIgnored @Dependency(\.boardClient) var boardClient
    @ObservationIgnored @Dependency(\.workRecordClient) var workRecordClient
    @ObservationIgnored @Dependency(\.date) var date
    @ObservationIgnored @Dependency(\.uuid) var uuid
    @ObservationIgnored @Dependency(\.timeZone) var deviceTimeZone
    @ObservationIgnored @Dependency(\.continuousClock) var clock

    init(context: StoreContext, toasts: ToastCenter) {
        @Dependency(\.date) var date
        self.context = context
        self.toasts = toasts
        statusNow = context.currentDay.now(at: date.now)
        calendarMonth = context.currentDay.businessDate
        refreshQueue = RefreshQueue { [weak self] in
            guard let self else { return .superseded }
            return try await read()
        }
    }

    // MARK: Dates

    var canManage: Bool { context.canManage }
    /// The store's current business day.
    var today: BusinessDate { context.currentDay.businessDate }
    /// The date the header shows: the one asked for, an employee's future date moved back to today.
    var selectedDate: BusinessDate { target(today: today) }
    /// The date the rules apply to: the board's own, or the selected one before any board arrived.
    var viewDate: BusinessDate { board.value?.businessDate ?? selectedDate }
    var isCurrentBusinessDay: Bool { viewDate == today }
    var isFutureBusinessDay: Bool { viewDate > today }

    /// The date a read loads (`targetFor`): the one asked for, but an employee never reads a future date.
    func target(today: BusinessDate) -> BusinessDate {
        let requested = requestedDate ?? today
        return !canManage && requested > today ? today : requested
    }

    /// 今日记工, 未来记工 or 历史记工.
    var title: String {
        if selectedDate == today { return tr("今日记工") }
        return selectedDate > today ? tr("未来记工") : tr("历史记工")
    }

    /// The line under the title on another day (`dateHint`).
    var dateHint: String? {
        if selectedDate == today { return nil }
        if selectedDate > today { return tr("未来营业日；可提前添加员工") }
        return canManage ? tr("历史营业日；已日结时须先取消日结才能修改") : tr("历史营业日；只显示你自己的记工")
    }

    /// The days the calendar offers: ten years back; owners and managers also a year ahead, employees up to today.
    var calendarRange: ClosedRange<BusinessDate> {
        today.adding(months: -120) ... (canManage ? today.adding(months: 12) : today)
    }

    // MARK: Owner and manager layout

    /// Rows shown on the owner board, hidden ones left out (they are listed in `hiddenRows`).
    var rowDisplays: [BoardRowDisplay] {
        guard canManage, let board = board.value else { return [] }
        let isCurrent = board.businessDate == today
        let canMove = canChangeRowVisibility && !board.isClosed
        return board.rows.enumerated().filter { !$0.element.isHidden }.map { index, row in
            BoardRowDisplay(
                row: row,
                status: status(of: row, in: board),
                track: recordTrackItems(
                    row.workRecords,
                    canAdd: canAddRecord(to: row),
                    saving: saving.filter { $0.membershipID == row.membershipId && $0.businessDate == board.businessDate },
                    arrival: quickRecordArrival,
                ),
                count: leftTrackRecordCount(row.workRecords),
                showsTotals: canViewEmployeeTotals(
                    role: context.role,
                    viewerMembershipID: context.membershipID,
                    rowMembershipID: row.membershipId,
                ),
                recordsEnabled: isCurrent || canManage,
                canMoveUp: canMove && index > 0,
                canMoveDown: canMove && index < board.rows.count - 1,
                opensStatement: context.isCurrentMember(row.membershipId),
            )
        }
    }

    /// Hidden rows with 恢复显示, for owners and managers who may change visibility.
    var hiddenRows: [BoardRow] {
        guard canChangeRowVisibility, let board = board.value else { return [] }
        return board.rows.filter(\.isHidden)
    }

    /// Hide, show and move rows (`canChangeRowVisibility`): owners and managers, on an open day, or on a closed
    /// past day.
    var canChangeRowVisibility: Bool {
        guard canManage, let board = board.value else { return false }
        return !board.isClosed || (!isCurrentBusinessDay && !isFutureBusinessDay)
    }

    /// A quick record of the viewed day is still being written, or its result is unknown (`pendingDayWrites` in
    /// today-board.tsx).
    var hasPendingDayWrites: Bool {
        saving.contains { $0.businessDate == viewDate }
    }

    /// The viewed day's quick records whose employee has no row on screen: it was hidden or removed, here or on another
    /// device, while the write ran or its result was unknown. The page lists them itself, so their 重试 stays in reach.
    var savingWithoutRow: [SavingRecord] {
        guard canManage, let board = board.value else { return [] }
        let shown = Set(board.rows.filter { !$0.isHidden }.map(\.membershipId))
        return saving.filter { $0.businessDate == board.businessDate && !shown.contains($0.membershipID) }
    }

    /// Whose quick record `saving` is.
    func employeeName(of saving: SavingRecord) -> String {
        submissions[saving.id]?.employeeName ?? ""
    }

    /// Records waiting for payment on the whole board (owners and managers) or the viewer's row (employees).
    var pendingCount: Int {
        guard let board = board.value else { return 0 }
        guard canManage else { return employeeDisplay.pendingCount }
        return board.rows.flatMap(\.workRecords).count { $0.status == .pendingPayment }
    }

    /// The closing entry on the notice row (owners and managers): 取消日结 on a closed day, else 日结. The closing
    /// page reads the preview itself, so the board sends no extra request (`homeClosingAction` without warnings).
    var closingEntryTitle: String? {
        guard canManage, let board = board.value else { return nil }
        return HomeClosingAction(isClosed: board.isClosed, warnings: []) == .cancel ? tr("取消日结") : tr("日结")
    }

    /// Active members not on the day's board yet (`availableMembers`), for 添加员工.
    var availableMembers: [StoreMember] {
        guard canManage, let board = board.value, !board.isClosed else { return [] }
        let onBoard = Set(board.rows.map(\.membershipId))
        return context.members.filter { $0.status == "ACTIVE" && $0.isServiceProvider && !onBoard.contains($0.id) }
    }

    /// Rows that count in the day's order.
    var activeRowCount: Int {
        board.value?.rows.count { !$0.isHidden } ?? 0
    }

    /// 每周排工 is offered on today and future days.
    var canOpenWeeklyDispatch: Bool {
        canManage && (isCurrentBusinessDay || isFutureBusinessDay)
    }

    /// The rank item's title, or nil when the day cannot be ranked (`canGenerateDailyRanking`).
    var rankTitle: String? {
        guard let board = board.value else { return nil }
        let allowed = canGenerateDailyRanking(
            canManage: canManage,
            enabled: board.ranking.enabled,
            isCurrentBusinessDay: isCurrentBusinessDay,
            isFutureBusinessDay: isFutureBusinessDay,
            isClosed: board.isClosed,
            activeRowCount: activeRowCount,
        )
        return allowed ? dailyRankingActionLabel(rankedAt: board.ranking.rankedAt, isCurrentBusinessDay: isCurrentBusinessDay) : nil
    }

    /// The day's order as text for the group chat (`dailyRankingText`); nil without active rows.
    var rankingText: String? {
        guard canManage, let board = board.value, activeRowCount > 0 else { return nil }
        let rows = board.rows.map { DailyRankingRow(isHidden: $0.isHidden, displayName: $0.membership.displayName) }
        return dailyRankingText(businessDate: board.businessDate, rows: rows)
    }

    // MARK: Employee layout

    /// The employee version's data: the viewer's own row only (tech spec 9.4: other employees' names, records and
    /// amounts never reach the view).
    var employeeDisplay: EmployeeBoardDisplay {
        guard let board = board.value else {
            return EmployeeBoardDisplay(
                isToday: isCurrentBusinessDay, isDayClosed: false,
                records: [], saving: [], canAdd: false, canClockIn: false, recordsEnabled: false, pendingCount: 0,
            )
        }
        let row = board.rows.first { $0.membershipId == context.membershipID }
        let isCurrent = board.businessDate == today
        let records = (row?.workRecords ?? []).sorted { ($0.startAt, $0.id) > ($1.startAt, $1.id) }
        return EmployeeBoardDisplay(
            isToday: isCurrent,
            isDayClosed: board.isClosed,
            row: row,
            status: row.map { status(of: $0, in: board) },
            records: records,
            saving: saving.filter { $0.membershipID == context.membershipID && $0.businessDate == board.businessDate },
            canAdd: row.map(canAddRecord(to:)) ?? false,
            canClockIn: canShowEmployeeClockIn(
                role: context.role,
                isServiceProvider: context.isServiceProvider,
                isCurrentBusinessDay: isCurrent,
                isClosed: board.isClosed,
                hasOwnRow: row != nil,
            ),
            recordsEnabled: isCurrent || canManage,
            pendingCount: records.count { $0.status == .pendingPayment },
        )
    }

    /// The gift card panel's board: an employee's copy keeps only their own row.
    var salesBoard: BoardResponse? {
        guard var board = board.value else { return nil }
        if !canManage { board.rows = board.rows.filter { $0.membershipId == context.membershipID } }
        return board
    }

    /// Gift card sales and lost customers show on today's board, and on any day for owners and managers.
    var showsSalesPanels: Bool {
        canManage || isCurrentBusinessDay
    }

    private func status(of row: BoardRow, in board: BoardResponse) -> EmployeeRowStatus {
        employeeRowStatus(
            row,
            day: BoardDayState(
                isCurrent: board.businessDate == today,
                isFuture: board.businessDate > today,
                isClosed: board.isClosed,
            ),
            now: statusNow,
            timeZone: context.timeZone,
        )
    }
}
