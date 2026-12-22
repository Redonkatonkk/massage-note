import Dependencies
import FeatureRecordEditor
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// The closing page's state (tech spec 9.9): the day's preview and cash rows, read together; what the caller's board
/// lends the page; the bottom action; the writes (close, force, cancel, settle, settle all, reopen), their prompts and
/// their error paths (tech spec 7.6).
@MainActor
@Observable
final class ClosingModel {
    let date: BusinessDate
    private(set) var preview: Loadable<ClosingPreview> = .idle
    private(set) var cash: Loadable<CashSettlementResponse> = .idle
    private(set) var previewUpdated: Date?
    private(set) var cashUpdated: Date?
    /// The caller's board of this day, as it last was (`boardChanged`).
    private(set) var board: ClosingBoardContext?
    /// A write is running: every write control is disabled.
    private(set) var isWriting = false
    /// The last write's result is unknown; the page (or the reason sheet) offers 重试 with the same key.
    private(set) var uncertainWrite: UncertainWrite?
    /// The record editor opened from a warning (full screen).
    var editorRoute: RecordRoute?
    /// 还有员工现金未结，确认日结？
    var isConfirmingCash = false
    /// The reason sheet on screen (强制日结 or 取消已结现金).
    var reasonPrompt: ClosingReasonPrompt?
    /// What was typed in the reason sheet. Kept after a refused write and when the same prompt opens again.
    var reason = ""

    @ObservationIgnored private let context: StoreContext
    @ObservationIgnored private let toasts: ToastCenter
    @ObservationIgnored private let refreshQueue: RefreshQueue
    @ObservationIgnored private var hasAppeared = false
    /// Hears the store from the first appearance until the page is closed.
    @ObservationIgnored private let changes: PageChanges
    /// The caller's board still shows this day, so its drawer balance follows the day's cash.
    @ObservationIgnored private var boardShowsThisDay = false
    /// The prompt `reason` was typed for.
    @ObservationIgnored private var reasonOwner: String?
    @ObservationIgnored @Dependency(\.closingClient) private var closingClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid
    @ObservationIgnored @Dependency(\.date.now) private var now

    init(context: StoreContext, toasts: ToastCenter, date: BusinessDate) {
        self.context = context
        self.toasts = toasts
        self.date = date
        changes = PageChanges(bus: context.changeBus) { ClosingRules.needsRefresh(after: $0, date: date) }
        let reader = ClosingReader()
        refreshQueue = RefreshQueue { try await reader.read() }
        reader.model = self
    }

    var storeID: String { context.storeID }

    /// The bottom button; nil until the preview is in.
    var pageAction: ClosingPageAction? { preview.value.map(ClosingPageAction.init) }

    /// The reason sheet can send: a reason is typed, nothing is running and no unknown result waits for 重试.
    var canSubmitReason: Bool { !Self.trimmed(reason).isEmpty && !isWriting && uncertainWrite == nil }

    // MARK: Board

    /// The caller's board changed; nil once it shows another day (midnight passed while this page is open). The page
    /// keeps the last record lines and drawer balance then: they are still this day's.
    func boardChanged(_ next: ClosingBoardContext?) {
        boardShowsThisDay = next != nil
        if let next { board = next }
    }

    /// The day's cash moved. A balance kept from a board that has moved on would no longer be right.
    private func dropKeptDrawer() {
        if !boardShowsThisDay { board?.cashBalance = nil }
    }

    // MARK: Reads

    /// The view appeared: the first time reads. Later appearances (back from a statement, the editor or another tab)
    /// read only through `observeChanges()`, when a change to this day arrived meanwhile or the last read failed.
    func appear() async {
        guard !hasAppeared else { return }
        hasAppeared = true
        _ = try? await refreshQueue.request().value
    }

    /// Retry and pull to refresh.
    func reload() async {
        _ = try? await refreshQueue.requestOwn().value
    }

    /// Runs while the view is on screen: every change the page shows (tech spec 8.4) re-reads at once, one missed while
    /// the page was covered re-reads on return.
    func observeChanges() async {
        await changes.observe(needsRead: { hasAppeared && (preview.error != nil || cash.error != nil) }) { [weak self] in
            await self?.refreshQueue.request()
        }
    }

    /// One read of the preview and the cash rows in parallel. A failed cash read keeps the preview; a failed
    /// preview read fails the refresh.
    fileprivate func read() async throws -> RefreshQueue.Outcome {
        preview = preview.reloading
        cash = cash.reloading
        let client = closingClient
        let storeID = storeID
        let date = date
        async let previewRead = Self.capture { try await client.preview(storeID, date) }
        async let cashRead = Self.capture { try await client.cashSettlements(storeID, date) }
        let (previewResult, cashResult) = await (previewRead, cashRead)
        switch cashResult {
        case let .success(value):
            if let shown = cash.value, shown.rows != value.rows { dropKeptDrawer() }
            cash = .loaded(value)
            cashUpdated = now
        case let .failure(error):
            cash = cash.failing(error)
        }
        switch previewResult {
        case let .success(value):
            preview = .loaded(value)
            previewUpdated = now
            return .applied
        case let .failure(error):
            preview = preview.failing(error)
            throw error
        }
    }

    private nonisolated static func capture<Value: Sendable>(
        _ operation: @Sendable () async throws -> Value,
    ) async -> Result<Value, AppError> {
        do {
            return try await .success(operation())
        } catch {
            return .failure(AppError(error))
        }
    }

    // MARK: Closing

    /// 日结: closes at once, or asks first when only cash is unsettled.
    func close() async {
        switch pageAction {
        case .close?:
            await submit(.close(CloseBusinessDayInput(force: false)))
        case .closeConfirmingCash?:
            isConfirmingCash = true
        default:
            break
        }
    }

    /// The cash question was answered with 日结.
    func confirmCashClose() async {
        isConfirmingCash = false
        await submit(.close(CloseBusinessDayInput(force: false, confirmUnsettledCash: true)))
    }

    /// 取消日结 with the active closing's version.
    func cancelClosing() async {
        guard case let .cancel(version?)? = pageAction else { return }
        await submit(.cancel(CancelBusinessDayClosingInput(version: version)))
    }

    // MARK: Cash

    /// What a member's row opens: that member's statement. Nil for a member who left the store, whose statement the
    /// server no longer sends (404).
    func statementRoute(for row: CashSettlementRow) -> ClosingMemberRoute? {
        guard context.isCurrentMember(row.membershipId) else { return nil }
        return ClosingMemberRoute(membershipID: row.membershipId, displayName: row.displayName, date: date)
    }

    /// 已结现金 for one row, echoing its version, daily-settlement mode and payout revision (`toggleCash`).
    func settle(_ row: CashSettlementRow) async {
        let input = SettleCashInput(
            dailySettlementEnabled: row.dailySettlementEnabled ?? false,
            payoutRevision: row.payout?.revision,
            version: row.version,
        )
        await submit(.settle(membershipID: row.membershipId, input))
    }

    /// 确认全部现金交接: the server wants every row of the day at its current version.
    func settleAll() async {
        guard let rows = cash.value?.rows, !rows.isEmpty else { return }
        let settlements = rows.map { row in
            SettleAllCashInput.Settlement(
                membershipId: row.membershipId,
                dailySettlementEnabled: row.dailySettlementEnabled ?? false,
                payoutRevision: row.payout?.revision,
                version: row.version,
            )
        }
        await submit(.settleAll(SettleAllCashInput(settlements: settlements)))
    }

    // MARK: Reason sheet

    /// 强制日结: asks for a reason first.
    func beginForce() {
        openPrompt(.force)
    }

    /// 取消已结现金: asks for a reason first.
    func beginReopen(_ row: CashSettlementRow) {
        openPrompt(.reopen(row))
    }

    /// The sheet's button: sends the trimmed reason.
    func submitReason() async {
        guard let prompt = reasonPrompt, canSubmitReason else { return }
        await submit(prompt.write(reason: Self.trimmed(reason)))
    }

    /// The sheet was closed without sending. An unknown result is dropped: the read already started shows it.
    func dismissReasonPrompt() {
        reasonPrompt = nil
        uncertainWrite = nil
    }

    private func openPrompt(_ prompt: ClosingReasonPrompt) {
        if reasonOwner != prompt.id {
            reason = ""
            reasonOwner = prompt.id
        }
        reasonPrompt = prompt
    }

    // MARK: Uncertain writes

    /// 重试 after an unknown result: the same body and key, so the server runs it at most once.
    func retry(_ pending: UncertainWrite) async {
        uncertainWrite = nil
        await perform(pending.write, key: pending.key)
    }

    func dismissUncertain() {
        uncertainWrite = nil
    }

    // MARK: Records

    /// Opens a warning's record in the editor.
    func openRecord(_ recordID: String) {
        editorRoute = .recordID(recordID, businessDate: date, isDayClosed: preview.value?.isClosed ?? false)
    }

    /// The editor closed. Returns the re-read it started, if any (tests await it).
    @discardableResult
    func editorFinished(_ outcome: RecordEditorOutcome?) -> Task<Void, Never>? {
        editorRoute = nil
        switch outcome {
        case .saved?, .unresolved?:
            return refreshAfterOwnChange()
        case let .deleted(record)?:
            toasts.showUndo(RecordDeletion.deletedMessage(record)) { [weak self] in await self?.undoDelete(record) }
            return refreshAfterOwnChange()
        case .cancelClosingRequested?, nil:
            // Already on this day's closing page: 取消日结 is at the bottom.
            return nil
        }
    }

    /// A record changed, or may have: the calendar's marks go stale with the page's own numbers.
    private func refreshAfterOwnChange() -> Task<Void, Never> {
        context.calendar.invalidate()
        return Task { _ = try? await refreshQueue.requestOwn().value }
    }

    /// Runs from the toast's task, so the page's dependencies are passed on explicitly.
    private func undoDelete(_ record: WorkRecord) async {
        let storeID = storeID
        let outcome = await withDependencies(from: self) {
            await RecordDeletion.undo(storeID: storeID, deleted: record)
        }
        switch outcome {
        case .succeeded:
            toasts.show(tr("删除已撤销"), style: .success)
            await refreshAfterOwnChange().value
        case let .uncertain(error):
            // Same as the board: offer 重试; a restored record no longer matches the version, so it cannot run twice.
            guard !error.isCancellation else { return }
            toasts.showRetry(tr("网络不稳定，结果未确认"), runningTitle: tr("撤销中…")) { [weak self] in
                await self?.undoDelete(record)
            }
        case let .failed(error):
            toasts.show(error)
        }
    }

    // MARK: Writing

    private func submit(_ write: ClosingWrite) async {
        await perform(write, key: IdempotencyKey(uuid: uuid()))
    }

    private func perform(_ write: ClosingWrite, key: IdempotencyKey) async {
        guard !isWriting else { return }
        isWriting = true
        defer { isWriting = false }
        let outcome = await WriteOutcome.perform { try await send(write, key: key) }
        switch outcome {
        case .succeeded:
            if write.changesCalendar {
                context.calendar.invalidate()
            } else {
                // Every other write hands cash over or takes it back.
                dropKeptDrawer()
            }
            if write.carriesReason {
                reasonPrompt = nil
                reason = ""
            }
            toasts.show(write.successMessage, style: .success)
            _ = try? await refreshQueue.requestOwn().value
        case let .uncertain(error):
            uncertainWrite = UncertainWrite(write: write, key: key, error: error)
            if write.changesCalendar { context.calendar.invalidate() }
            // If it did run, the page shows it; the read is not awaited so the question appears at once.
            await refreshQueue.request()
        case let .failed(error):
            await handleFailure(error, of: write)
        }
    }

    private func send(_ write: ClosingWrite, key: IdempotencyKey) async throws {
        switch write {
        case let .close(input):
            try await closingClient.close(storeID, date, input, key)
        case let .cancel(input):
            try await closingClient.cancel(storeID, date, input, key)
        case let .settle(membershipID, input):
            try await closingClient.settle(storeID, date, membershipID, input, key)
        case let .settleAll(input):
            try await closingClient.settleAll(storeID, date, input, key)
        case let .reopen(membershipID, input):
            try await closingClient.reopen(storeID, date, membershipID, input, key)
        }
    }

    /// A refused write keeps what the user typed and shows why. A 409 (the two stale-preview codes among them)
    /// shows the server's latest copy at once, closes the reason sheet and re-reads the page; nothing is resent.
    private func handleFailure(_ error: AppError, of write: ClosingWrite) async {
        let cashQuestion = error.code == ClosingErrorCode.unsettledCashRequiresConfirmation
        guard error.kind == .conflict || cashQuestion || error.code == ClosingErrorCode.warningsRequireForce else {
            toasts.show(error)
            return
        }
        showLatest(from: error)
        if write.carriesReason { reasonPrompt = nil }
        guard cashQuestion else {
            toasts.show(error)
            _ = try? await refreshQueue.requestOwn().value
            return
        }
        // As on the web, a fresh preview with only cash left asks the cash question instead of showing an error.
        _ = try? await refreshQueue.requestOwn().value
        if pageAction == .closeConfirmingCash {
            isConfirmingCash = true
        } else {
            toasts.show(error)
        }
    }

    /// The server's latest copy from a 409: the day's preview (the stale-preview codes) or one member's cash row.
    /// Anything else (a closing or settlement record) waits for the re-read.
    private func showLatest(from error: AppError) {
        guard let data = error.latestResourceData else { return }
        if let latest = try? MNJSON.decoder.decode(ClosingPreview.self, from: data) {
            guard latest.storeId == storeID, latest.businessDate == date else { return }
            preview = .loaded(latest)
            previewUpdated = now
        } else if let row = try? MNJSON.decoder.decode(CashSettlementRow.self, from: data),
                  var response = cash.value,
                  let index = response.rows.firstIndex(where: { $0.membershipId == row.membershipId }) {
            if response.rows[index] != row { dropKeptDrawer() }
            response.rows[index] = row
            cash = .loaded(response)
            cashUpdated = now
        }
    }

    private static func trimmed(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// Lets the refresh queue, created in `ClosingModel.init`, call back into the model without a retain cycle. Once
/// the page is gone a read applies nothing and reports `.applied`, so no waiter is carried into another read.
@MainActor
private final class ClosingReader {
    weak var model: ClosingModel?

    func read() async throws -> RefreshQueue.Outcome {
        guard let model else { return .applied }
        return try await model.read()
    }
}
