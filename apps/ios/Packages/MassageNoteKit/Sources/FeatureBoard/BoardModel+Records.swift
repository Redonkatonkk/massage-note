import Dependencies
import FeatureRecordEditor
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings

// Records on the board: 记一笔 (tech spec 9.5) and the record editor's outcomes (9.6). The quick record writes in
// the background like apps/web/lib/work-record-saves.ts: the sheet closes at once, a 正在保存… chip holds the place,
// the returned record replaces it, then the board is read again.

extension BoardModel {
    /// Refusals of a quick record that the catalog on the phone causes: its service or price is no longer the server's.
    nonisolated static let staleCatalogCodes: Set<String> = [
        "SERVICE_PRICE_OPTION_STALE", "SERVICE_PRICE_OPTION_REQUIRED", "SERVICE_ITEM_NOT_FOUND",
    ]

    /// The server keeps a write's answer for 24 hours; the same key says this afterwards (`settleExpired`).
    nonisolated static let expiredKeyCode = "IDEMPOTENCY_KEY_EXPIRED"

    /// Whether 记一笔 is offered on `row` (tech spec 9.4): the day is open, the row is shown, and it is today or the
    /// viewer is an owner or manager. Not for a member who left the store: the server records only for active service
    /// providers (`SERVICE_PROVIDER_NOT_FOUND`).
    func canAddRecord(to row: BoardRow) -> Bool {
        guard let board = board.value, context.isCurrentMember(row.membershipId) else { return false }
        return !board.isClosed && !row.isHidden && (board.businessDate == today || canManage)
    }

    /// Opens 记一笔 for `row`: the first enabled service, the store's current time, a new idempotency key.
    func openQuickRecord(for row: BoardRow) {
        guard canAddRecord(to: row) else { return }
        presentQuickRecord(membershipID: row.membershipId, name: row.membership.displayName, restoring: nil, error: nil)
    }

    func presentQuickRecord(membershipID: String, name: String, restoring draft: QuickRecordModel.Draft?, error: String?) {
        guard let board = board.value else { return }
        let model = QuickRecordModel(
            employeeMembershipID: membershipID,
            employeeName: name,
            businessDate: board.businessDate,
            timeZone: context.timeZone,
            catalog: context.catalog,
            startTime: StoreTime.now(in: context.timeZone, at: context.currentDay.now(at: date.now)),
            key: IdempotencyKey(uuid: uuid()),
            restoring: draft,
            error: error,
        )
        model.onSubmit = { [weak self] submission in self?.submit(submission) }
        model.onDetailed = { [weak self] seed in self?.openDetailed(seed) }
        sheet = .quickRecord(model)
    }

    /// 详细记工: closes the sheet, then opens the full form with the sheet's choices (`sheetDismissed`).
    func openDetailed(_ seed: NewRecordSeed) {
        editorAfterSheet = .new(seed)
        sheet = nil
    }

    /// The sheet has gone: reveals a quick card, or opens the editor 详细记工 asked for.
    func sheetDismissed() {
        quickRecordArrival?.waitsForSheet = false
        guard let next = editorAfterSheet else { return }
        editorAfterSheet = nil
        editor = next
    }

    /// A duration (or 确认) was tapped: the sheet closes, a 正在保存… chip appears and the write runs in the
    /// background. A key that is already being written is not sent twice (`submit` in work-record-saves.ts).
    func submit(_ submission: QuickRecordModel.Submission) {
        guard submissions[submission.saving.id] == nil else { return }
        quickRecordArrival = QuickRecordArrival(id: submission.saving.id)
        sheet = nil
        var pending = submission.saving
        if pending.summary.isHighlighted {
            pending.isDispatchExcluded = context.details?.excludeHighlightedFromDispatch == true
        }
        saving.append(pending)
        submissions[submission.saving.id] = submission
        lastQuickWrite = Task { [weak self] in
            await self?.send(submission)
        }
    }

    /// 重试 on an uncertain chip: the same request with the same key, so a write the server already ran is not
    /// repeated (tech spec 7.6).
    func retrySaving(_ id: String) {
        guard let submission = submissions[id], let index = saving.firstIndex(where: { $0.id == id }),
              saving[index].isUncertain
        else { return }
        saving[index].isUncertain = false
        lastQuickWrite = Task { [weak self] in
            await self?.send(submission)
        }
    }

    /// Sends one quick record and settles its chip.
    func send(_ submission: QuickRecordModel.Submission) async {
        let id = submission.saving.id
        let storeID = context.storeID
        let client = workRecordClient
        let outcome = await WriteOutcome.perform {
            try await client.createQuick(storeID, submission.input, submission.key)
        }
        switch outcome {
        case let .succeeded(record):
            if quickRecordArrival?.id == id { quickRecordArrival?.recordID = record.id }
            finishSaving(id)
            toasts.show(tr("记工已保存"), style: .success)
            place(record)
            await requestRead()
        case let .uncertain(error):
            if error.code == Self.expiredKeyCode, await settleExpired(submission) { return }
            guard let index = saving.firstIndex(where: { $0.id == id }) else { return }
            saving[index].isUncertain = true
            if !error.isCancellation {
                toasts.showRetry(tr("网络不稳定，结果未确认")) { [weak self] in
                    self?.retrySaving(id)
                }
            }
        case let .failed(error):
            // The sheet takes its services and prices when it opens, so the new ones have to be here first; the chip
            // holds the place meanwhile. If the read fails, the sheet still comes back with the reason.
            if Self.staleCatalogCodes.contains(error.code) { await refreshCatalog() }
            if quickRecordArrival?.id == id { quickRecordArrival = nil }
            finishSaving(id)
            restore(submission, after: error)
            if error.kind == .conflict { await requestRead() }
        }
    }

    /// Ends a quick record whose key has expired. The server answers so only for a key it holds an answer to, and stores
    /// that answer in the transaction of the write itself: the record was saved, at least 24 hours ago. The same key
    /// will never say more, and a new one would enter the record twice. The board is read first, so the record can be
    /// found there; while that fails the chip stays (false), as nothing on screen could show it.
    private func settleExpired(_ submission: QuickRecordModel.Submission) async -> Bool {
        await reloadBoardAndCalendar()
        guard board.error == nil else { return false }
        let id = submission.saving.id
        if quickRecordArrival?.id == id { quickRecordArrival = nil }
        finishSaving(id)
        toasts.show(tr("%@ 的这笔记工之前已保存，请先在看板核对", submission.employeeName))
        return true
    }

    /// Reads the catalog again (`onReload` for a stale price in today-board.tsx). While the board is off screen the read
    /// waits for its return, like every other.
    private func refreshCatalog() async {
        guard isOnScreen else {
            missed.add(.full, scope: .full)
            return
        }
        storeDataPending = true
        await requestRead()
    }

    /// A refused quick record: the sheet comes back with the choices and the reason, under a new key (the old one
    /// belongs to the refused request). When the board is off screen (another tab, another store), something else is
    /// open, or another day shows, only the reason shows.
    func restore(_ submission: QuickRecordModel.Submission, after error: AppError) {
        let message = error.displayMessage
        guard isOnScreen, sheet == nil, editor == nil,
              board.value?.businessDate == submission.saving.businessDate
        else {
            toasts.show(error)
            return
        }
        presentQuickRecord(
            membershipID: submission.saving.membershipID,
            name: submission.employeeName,
            restoring: submission.draft,
            error: message,
        )
    }

    func finishSaving(_ id: String) {
        saving.removeAll { $0.id == id }
        submissions[id] = nil
    }

    // MARK: Editor

    /// A chip or card was tapped: the record opens full screen; the money area focuses 刷卡大费.
    func openRecord(_ record: WorkRecord, focus: RecordEditorFocus? = nil) {
        guard let board = board.value else { return }
        editor = .existing(record, isDayClosed: board.isClosed, focus: focus)
    }

    /// The editor closed with `outcome` (nil: closed without a change).
    func finishEditor(_ outcome: RecordEditorOutcome?) {
        editor = nil
        switch outcome {
        case nil:
            return
        case let .saved(record):
            place(record)
            Task { [weak self] in await self?.requestRead() }
        case let .deleted(record):
            removeRecord(record.id)
            Task { [weak self] in await self?.reloadBoardAndCalendar() }
            toasts.showUndo(RecordDeletion.deletedMessage(record)) { [weak self] in
                await self?.undoDelete(record)
            }
        case .unresolved:
            Task { [weak self] in await self?.reloadBoardAndCalendar() }
        case let .cancelClosingRequested(date):
            openClosing(date)
        }
    }

    /// 撤销 on the 记工已删除 / 占位已删除 toast. Too late (15 seconds, or another member) fails with 已超过可撤销时间.
    func undoDelete(_ record: WorkRecord) async {
        let storeID = context.storeID
        let outcome = await withDependencies(from: self) {
            await RecordDeletion.undo(storeID: storeID, deleted: record)
        }
        switch outcome {
        case let .succeeded(restored):
            toasts.show(tr("删除已撤销"), style: .success)
            place(restored)
            await reloadBoardAndCalendar()
        case let .uncertain(error):
            guard !error.isCancellation else { return }
            toasts.showRetry(tr("网络不稳定，结果未确认"), runningTitle: tr("撤销中…")) { [weak self] in
                await self?.undoDelete(record)
            }
        case let .failed(error):
            toasts.show(error)
        }
    }

    // MARK: Local updates

    /// Shows a record from a write's answer at once (`mergeSavedRecord` in massage-note-app.tsx): in its employee's
    /// row in start order, replacing the copy shown so far, and updates the calendar marks. A record of another day,
    /// or of an employee without a row, waits for the read that follows. When the board already shows a later
    /// version (a read that ran after the write), the board stays and the read in flight is not superseded. Without
    /// a board on screen (another date loading) the calendar months are dropped.
    func place(_ record: WorkRecord) {
        guard var next = board.value else {
            invalidateCalendar()
            return
        }
        let previous = next.rows.lazy.flatMap(\.workRecords).first { $0.id == record.id }
        updateCalendar(after: record, previous: previous, boardDate: next.businessDate)
        if let previous, previous.version > record.version { return }
        for index in next.rows.indices {
            next.rows[index].workRecords.removeAll { $0.id == record.id }
        }
        if next.businessDate == record.businessDate,
           let index = next.rows.firstIndex(where: { $0.membershipId == record.employeeMembershipId }) {
            next.rows[index].workRecords.append(record)
            next.rows[index].workRecords.sort { ($0.startAt, $0.id) < ($1.startAt, $1.id) }
        }
        replaceBoard(next)
    }

    /// Takes a deleted record off the board before the read that follows.
    func removeRecord(_ id: String) {
        guard var next = board.value else { return }
        for index in next.rows.indices {
            next.rows[index].workRecords.removeAll { $0.id == id }
        }
        replaceBoard(next)
    }
}
