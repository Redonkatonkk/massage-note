import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings

// Board writes of owners and managers (tech spec 9.4 "员工行操作" and "更多菜单") and the employee's 上班: `run`,
// `setRowHidden`, `reorder`, `rankBoard`, `copyRanking` and the clock-in button of apps/web/app/today-board.tsx.

extension BoardModel {
    /// The server's answer when the store has no weekly dispatch to rank by yet (today-board.tsx `rankBoard`).
    nonisolated static let rankingSetupRequired = "DAILY_RANKING_SETUP_REQUIRED"

    /// Runs one board write (`run` in today-board.tsx): one at a time, with a key made here or, for 重试, the key of
    /// the uncertain attempt. While another write runs a new one is dropped (its controls are disabled), but a 重试 waits
    /// for its turn: its toast is used up. Uncertain: a toast with 重试 that sends the same request with the same key.
    /// Refused: `refused` may take the error (rank's setup error); otherwise its message shows, and a 409 re-reads the
    /// board so the latest state shows (tech spec 7.6). Returns whether the write succeeded.
    @discardableResult
    func runWrite<Value: Sendable>(
        key: IdempotencyKey? = nil,
        _ send: @escaping @MainActor @Sendable (IdempotencyKey) async throws -> Value,
        refused: @escaping @MainActor @Sendable (AppError) -> Bool = { _ in false },
        then succeeded: @escaping @MainActor @Sendable (Value) async -> Void,
    ) async -> Bool {
        while key != nil, isWriting {
            await withCheckedContinuation { writeWaiters.append($0) }
        }
        guard !isWriting else { return false }
        isWriting = true
        let key = key ?? IdempotencyKey(uuid: uuid())
        let outcome = await WriteOutcome.perform { try await send(key) }
        switch outcome {
        case let .succeeded(value):
            await succeeded(value)
            endWrite()
            return true
        case let .uncertain(error):
            endWrite()
            guard !error.isCancellation else { return false }
            offerRetry { [weak self] in
                await self?.runWrite(key: key, send, refused: refused, then: succeeded)
            }
            return false
        case let .failed(error):
            endWrite()
            if refused(error) { return false }
            toasts.show(error)
            if error.kind == .conflict { await reloadBoard() }
            return false
        }
    }

    /// The running write has ended: lets the 重试 that waits for it go.
    private func endWrite() {
        isWriting = false
        let waiters = writeWaiters
        writeWaiters = []
        for waiter in waiters {
            waiter.resume()
        }
    }

    /// The 重试 of an uncertain write, in a toast that holds the only copy of the request and its key. While another 重试
    /// waits or is being sent, that one's result would replace the toast, so the retry is held and offered afterwards.
    private func offerRetry(_ retry: @escaping Retry) {
        guard isRetrying else {
            showRetry([retry])
            return
        }
        heldRetries.append(retry)
    }

    /// One toast for every retry in `retries`; 重试 sends them one after the other. They run in a task of the model and
    /// not in the toast's action: the app runs one toast action at a time, and a retry that waits for another write would
    /// keep 撤销 of a deleted record out of reach until its seconds have passed.
    private func showRetry(_ retries: [Retry]) {
        toasts.showRetry(tr("网络不稳定，结果未确认")) { [weak self] in
            guard let self else { return }
            isRetrying = true
            lastRetry = Task { [weak self] in
                for retry in retries {
                    await retry()
                }
                self?.offerHeldRetries()
            }
        }
    }

    private func offerHeldRetries() {
        isRetrying = false
        let held = heldRetries
        heldRetries = []
        if !held.isEmpty { showRetry(held) }
    }

    // MARK: Rows

    /// 隐藏 (`setRowHidden(isHidden: true)`), or 恢复显示 from the hidden rows. The response's row and board versions
    /// update the board on screen at once (a row without real records is removed instead of hidden); the read that
    /// follows brings the totals.
    func setHidden(_ row: BoardRow, _ isHidden: Bool) async {
        guard canChangeRowVisibility, let board = board.value else { return }
        let storeID = context.storeID
        let date = board.businessDate
        let input = UpdateBoardRowInput(version: row.version, isHidden: isHidden)
        let client = boardClient
        let name = row.membership.displayName
        await runWrite { key in
            try await client.setRowHidden(storeID, date, row.id, input, key)
        } then: { [weak self] response in
            guard let self else { return }
            applyRowUpdate(response, date: date)
            let notice = if response.removed {
                tr("已移除 %@ 的当天上班记录", name)
            } else if isHidden {
                tr("已隐藏 %@", name)
            } else {
                tr("已恢复 %@", name)
            }
            toasts.show(notice, style: .success)
            await reloadBoard()
        }
    }

    /// 上移 or 下移: swaps the row with its neighbor in the server's order and sends the whole order (`reorder`).
    func move(_ row: BoardRow, by offset: Int) async {
        guard let board = board.value, !board.isClosed,
              let index = board.rows.firstIndex(where: { $0.id == row.id }),
              board.rows.indices.contains(index + offset)
        else { return }
        var rowIDs = board.rows.map(\.id)
        rowIDs.swapAt(index, index + offset)
        let storeID = context.storeID
        let date = board.businessDate
        let input = ReorderBoardInput(version: board.version, rowIds: rowIDs)
        let client = boardClient
        await runWrite { key in
            try await client.reorder(storeID, date, input, key)
        } then: { [weak self] _ in
            guard let self else { return }
            applyOrder(rowIDs, date: date)
            await reloadBoard()
        }
    }

    /// 添加员工: puts a member who is not on the day's board yet on it (`addRow`).
    func add(_ member: StoreMember) async {
        guard let board = board.value, !board.isClosed else { return }
        let storeID = context.storeID
        let date = board.businessDate
        let input = AddBoardRowInput(membershipId: member.id)
        let client = boardClient
        await runWrite { key in
            try await client.addRow(storeID, date, input, key)
        } then: { [weak self] _ in
            await self?.reloadBoard()
        }
    }

    /// 个人日结 of a row: pushes the member's statement of the viewed day (FeatureEarnings, tech spec 9.8). The server
    /// answers 404 for a member who left the store.
    func openStatement(_ row: BoardRow) {
        guard context.isCurrentMember(row.membershipId) else { return }
        route = .memberStatement(membershipID: row.membershipId, displayName: row.membership.displayName, date: viewDate)
    }

    /// 日结 or 取消日结 on the notice row: pushes the closing page of the viewed day (tech spec 9.9), which reads its
    /// preview and decides itself. 日结 waits for the day's quick records without a confirmed result, as on the web: one
    /// that never arrived would be missing from the closing, and its 重试 would be refused afterwards. One whose result is
    /// unknown does not settle by itself, so the toast names its employee and offers 重试, wherever its chip is.
    func openClosing() {
        guard canManage else { return }
        guard board.value?.isClosed == true || !hasPendingDayWrites else {
            guard let record = saving.first(where: { $0.businessDate == viewDate && $0.isUncertain }) else {
                toasts.show(tr("请先等待当天记工的保存结果确认"))
                return
            }
            toasts.showRetry(tr("%@ 有一笔记工的保存结果未确认，请重试后再日结", employeeName(of: record))) { [weak self] in
                self?.retrySaving(record.id)
            }
            return
        }
        openClosing(viewDate)
    }

    /// Pushes the closing page of `date`.
    func openClosing(_ date: BusinessDate) {
        route = .closing(date)
    }

    // MARK: Ranking

    /// 重新生成顺序 (`rank` with the board's version). When the store has no weekly dispatch yet the server answers
    /// `DAILY_RANKING_SETUP_REQUIRED`, and 每周排工 opens instead (today-board.tsx `rankBoard`).
    func rank() async {
        guard rankTitle != nil, let board = board.value else { return }
        let storeID = context.storeID
        let date = board.businessDate
        let input = RankBoardInput(version: board.version)
        let isCurrent = isCurrentBusinessDay
        let client = boardClient
        await runWrite { key in
            try await client.rank(storeID, date, input, key)
        } refused: { [weak self] error in
            guard error.code == Self.rankingSetupRequired else { return false }
            self?.sheet = .weeklyDispatch
            return true
        } then: { [weak self] _ in
            guard let self else { return }
            toasts.show(isCurrent ? tr("已生成今日顺序") : tr("已生成所选日期顺序"), style: .success)
            await reloadBoard()
        }
    }

    /// 复制排工顺序: hands the day's order (`dailyRankingText`) to `copy`, the pasteboard in the app.
    func copyRanking(using copy: (String) -> Void) {
        guard let rankingText else { return }
        copy(rankingText)
        toasts.show(tr("已复制"), style: .success)
    }

    /// 每周排工, from the 更多 menu or the empty board.
    func openWeeklyDispatch() {
        guard canOpenWeeklyDispatch else { return }
        sheet = .weeklyDispatch
    }

    /// 排序依据: read-only, on any day (design doc 5.1).
    func openRankingExplanation() {
        guard canManage, board.value != nil else { return }
        sheet = .rankingExplanation
    }

    // MARK: Employee

    /// 上班 (`clockIn`): the employee starts today's shift and joins the board.
    func clockIn() async {
        guard employeeDisplay.canClockIn else { return }
        let storeID = context.storeID
        let client = boardClient
        await runWrite { key in
            try await client.clockIn(storeID, key)
        } then: { [weak self] _ in
            guard let self else { return }
            toasts.show(tr("已上班，并加入今日表格"), style: .success)
            await reloadBoard()
        }
    }

    // MARK: Local updates

    /// Shows a row write's answer before the read that follows: the row's new version and visibility, or the row
    /// gone, and the board's new version. A read in flight is superseded so it cannot put the old row back.
    func applyRowUpdate(_ response: UpdateBoardRowResponse, date: BusinessDate) {
        guard var next = board.value, next.businessDate == date else { return }
        if response.removed {
            next.rows.removeAll { $0.id == response.row.id }
        } else if let index = next.rows.firstIndex(where: { $0.id == response.row.id }) {
            next.rows[index].isHidden = response.row.isHidden
            next.rows[index].version = response.row.version
        }
        next.version = response.board.version
        replaceBoard(next)
    }

    /// Shows a saved order before the read that follows.
    func applyOrder(_ rowIDs: [String], date: BusinessDate) {
        guard var next = board.value, next.businessDate == date else { return }
        let rows = Dictionary(next.rows.map { ($0.id, $0) }) { first, _ in first }
        next.rows = rowIDs.compactMap { rows[$0] }
        replaceBoard(next)
    }

    /// Puts a locally changed copy of the board on screen and supersedes any read started before (that read's own
    /// callers move on to the next read, `RefreshQueue`).
    func replaceBoard(_ next: BoardResponse) {
        generation += 1
        board = board.isLoading ? .loading(previous: next) : .loaded(next)
    }
}
