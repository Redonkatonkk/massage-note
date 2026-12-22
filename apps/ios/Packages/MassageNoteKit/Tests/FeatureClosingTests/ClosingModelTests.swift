import Dependencies
@testable import FeatureClosing
import FeatureRecordEditor
import Foundation
import MNCore
import MNModels
import MNSession
import MNStrings
import MNTestSupport
import Testing

/// `ClosingModel` against a fake server: reads, the bottom button's writes and bodies, and the error paths of tech
/// spec 7.6 and 9.9. Cash writes and the reason sheet are in `ClosingModelCashTests`.
struct ClosingModelTests {

    // MARK: Reads

    @Test func `the preview and the cash rows are read in parallel for the page's day`() async {
        let harness = await ClosingHarness { await $0.holdPreviewUntilCashStarts() }
        await harness.model.appear()
        #expect(harness.model.preview.value == SampleData.closingPreview)
        #expect(harness.model.cash.value == SampleData.cashSettlements)
        #expect(harness.model.previewUpdated == ClosingHarness.now)
        let store = SampleData.ID.store
        #expect(await harness.server.readTargets.sorted() == ["cash \(store) 2026-12-18", "preview \(store) 2026-12-18"])
    }

    @Test func `a failed preview read shows the error while the cash rows still load`() async {
        let harness = await ClosingHarness { await $0.set(preview: .failure(.networkDown)) }
        await harness.model.appear()
        #expect(harness.model.preview.error == .networkDown)
        #expect(harness.model.preview.value == nil)
        #expect(harness.model.cash.value == SampleData.cashSettlements)
        #expect(harness.model.pageAction == nil)
    }

    @Test func `a failed reload keeps the previous data`() async {
        let harness = await ClosingHarness()
        await harness.model.appear()
        await harness.server.set(cash: .failure(.networkDown))
        await harness.model.reload()
        #expect(harness.model.cash.error == .networkDown)
        #expect(harness.model.cash.value == SampleData.cashSettlements)
    }

    /// The view on screen, as its two `.task`s run the model; cancelling the task is the page being covered.
    private func show(_ harness: ClosingHarness) async -> Task<Void, Never> {
        let listening = Task { await harness.model.observeChanges() }
        await harness.model.appear()
        for _ in 0 ..< 50 {
            await Task.yield()
        }
        return listening
    }

    private func cover(_ listening: Task<Void, Never>) async {
        listening.cancel()
        await listening.value
    }

    @Test func `coming back to the page reads only for a change it missed or after a failed read`() async {
        let harness = await ClosingHarness()
        await cover(show(harness))
        await cover(show(harness))
        #expect(await harness.previewReads == 1)

        harness.context.changeBus.publish(.entity(type: "work_record", businessDate: SampleData.businessDate, revision: 8))
        for _ in 0 ..< 50 {
            await Task.yield()
        }
        #expect(await harness.previewReads == 1)
        await cover(show(harness))
        #expect(await harness.eventually { await harness.previewReads == 2 })

        await harness.server.set(cash: .failure(.networkDown))
        await harness.model.reload()
        await harness.server.set(cash: .success(SampleData.cashSettlements))
        await cover(show(harness))
        #expect(await harness.eventually { harness.model.cash.error == nil })
        #expect(await harness.previewReads == 4)
    }

    @Test func `realtime changes of this day re-read, unrelated ones do not`() async {
        let harness = await ClosingHarness()
        await harness.model.appear()
        let listening = Task { await harness.model.observeChanges() }
        defer { listening.cancel() }
        for _ in 0 ..< 20 {
            await Task.yield()
        }
        let bus = harness.context.changeBus
        bus.publish(.entity(type: "lost_customer", businessDate: SampleData.businessDate, revision: 5))
        bus.publish(.entity(type: "work_record", businessDate: SampleData.businessDate.adding(days: -1), revision: 6))
        bus.publish(.entity(type: "daily_cash_settlement", businessDate: SampleData.businessDate, revision: 7))
        #expect(await harness.eventually { await harness.previewReads == 2 })
        #expect(await harness.cashReads == 2)
    }

    // MARK: Bottom button

    @Test func `closing without blocking checks sends force false, toasts and re-reads`() async {
        let harness = await ClosingHarness(preview: .clean)
        await harness.model.appear()
        #expect(harness.model.pageAction == .close)
        await harness.model.close()
        #expect(await harness.writes == [SentWrite(write: .close(CloseBusinessDayInput(force: false)), key: Self.key(0))])
        #expect(harness.toasts.current?.message == tr("已日结"))
        #expect(harness.toasts.current?.style == .success)
        #expect(await harness.previewReads == 2)
        #expect(!harness.model.isWriting)
    }

    @Test func `only unsettled cash asks first, then confirms the cash`() async {
        let harness = await ClosingHarness(preview: .cashOnly)
        await harness.model.appear()
        await harness.model.close()
        #expect(harness.model.isConfirmingCash)
        #expect(await harness.writes.isEmpty)
        await harness.model.confirmCashClose()
        #expect(!harness.model.isConfirmingCash)
        let body = CloseBusinessDayInput(force: false, confirmUnsettledCash: true)
        #expect(await harness.writes.map(\.write) == [.close(body)])
    }

    @Test func `other blocking checks disable 日结; 强制日结 sends the trimmed reason`() async {
        let harness = await ClosingHarness()
        await harness.model.appear()
        #expect(harness.model.pageAction == .blocked(reason: tr("还有 %d 笔待结账，结清后可日结。", 1)))
        await harness.model.close()
        #expect(await harness.writes.isEmpty)
        harness.model.beginForce()
        #expect(harness.model.reasonPrompt == .force)
        harness.model.reason = "   "
        #expect(!harness.model.canSubmitReason)
        await harness.model.submitReason()
        #expect(await harness.writes.isEmpty)
        harness.model.reason = "  客人明天来付  "
        await harness.model.submitReason()
        let body = CloseBusinessDayInput(force: true, forceReason: "客人明天来付")
        #expect(await harness.writes.map(\.write) == [.close(body)])
        #expect(harness.model.reasonPrompt == nil)
        #expect(harness.model.reason.isEmpty)
        #expect(harness.toasts.current?.message == tr("已日结"))
    }

    @Test func `reopening the day sends the active closing's version`() async {
        let closing = ActiveClosingSummary(
            id: "c1",
            cycleNo: 2,
            status: "CLOSED",
            isForced: false,
            version: 4,
            closedAt: ClosingHarness.now,
        )
        let harness = await ClosingHarness(preview: .sample([], closing: closing))
        await harness.model.appear()
        #expect(harness.model.pageAction == .cancel(version: 4))
        await harness.model.cancelClosing()
        #expect(await harness.writes.map(\.write) == [.cancel(CancelBusinessDayClosingInput(version: 4))])
        #expect(harness.toasts.current?.message == tr("已取消日结，可以继续修改记工"))
    }

    @Test func `a closed day without an active closing sends nothing`() async {
        var preview = ClosingPreview.clean
        preview.isClosed = true
        let harness = await ClosingHarness(preview: preview)
        await harness.model.appear()
        #expect(harness.model.pageAction == .cancel(version: nil))
        await harness.model.cancelClosing()
        #expect(await harness.writes.isEmpty)
    }

    // MARK: Stale preview

    @Test func `unsettled cash found by the server re-reads and asks the cash question`() async {
        let harness = await ClosingHarness(preview: .clean) {
            await $0.failNextWrite(with: .conflict(ClosingErrorCode.unsettledCashRequiresConfirmation))
            await $0.afterWrite(preview: .cashOnly)
        }
        await harness.model.appear()
        await harness.model.close()
        #expect(await harness.previewReads == 2)
        #expect(harness.model.pageAction == .closeConfirmingCash)
        #expect(harness.model.isConfirmingCash)
        #expect(harness.toasts.current == nil)
    }

    @Test func `warnings found by the server re-read and show the error, nothing is resent`() async {
        let harness = await ClosingHarness(preview: .clean) {
            await $0.failNextWrite(with: .conflict(ClosingErrorCode.warningsRequireForce))
            await $0.afterWrite(preview: SampleData.closingPreview)
        }
        await harness.model.appear()
        await harness.model.close()
        #expect(await harness.previewReads == 2)
        #expect(await harness.writes.count == 1)
        #expect(harness.toasts.current?.message == "conflict \(ClosingErrorCode.warningsRequireForce)")
        #expect(harness.toasts.current?.style == .error)
        guard case .blocked? = harness.model.pageAction else {
            Issue.record("expected the blocked button")
            return
        }
    }

    @Test func `the server's latest preview shows at once, even when the re-read fails`() async throws {
        let latest = try LatestCopy.preview()
        let harness = await ClosingHarness(preview: .clean) {
            await $0.failNextWrite(with: .conflict(ClosingErrorCode.warningsRequireForce, latest: latest))
        }
        await harness.model.appear()
        await harness.server.set(preview: .failure(.networkDown))
        await harness.model.close()
        let shown = try #require(harness.model.preview.value)
        #expect(shown.warnings.map(\.code) == [.pendingPayment, .tipMissing])
        #expect(harness.model.preview.error == .networkDown)
        #expect(harness.model.pageAction == .blocked(reason: tr("还有 %d 笔待结账，结清后可日结。", 1)))
    }

    @Test func `a latest preview of another day is not shown`() async throws {
        let latest = try LatestCopy.preview(date: SampleData.businessDate.adding(days: -1))
        let harness = await ClosingHarness(preview: .clean) {
            await $0.failNextWrite(with: .conflict(ClosingErrorCode.warningsRequireForce, latest: latest))
        }
        await harness.model.appear()
        await harness.server.set(preview: .failure(.networkDown))
        await harness.model.close()
        #expect(harness.model.preview.value == .clean)
    }

    // MARK: Uncertain and failed writes

    @Test func `an unknown result offers retry with the same key`() async throws {
        let harness = await ClosingHarness(preview: .clean) { await $0.failNextWrite(with: .networkDown) }
        await harness.model.appear()
        await harness.model.close()
        let pending = try #require(harness.model.uncertainWrite)
        #expect(pending.key == Self.key(0))
        await harness.model.retry(pending)
        let writes = await harness.writes
        #expect(writes.count == 2)
        #expect(writes.map(\.key) == [Self.key(0), Self.key(0)])
        #expect(writes[0].write == writes[1].write)
        #expect(harness.model.uncertainWrite == nil)
        #expect(harness.toasts.current?.message == tr("已日结"))
    }

    @Test func `a refused write shows the message, re-reads nothing and gets a new key next time`() async {
        let refusal = AppError(kind: .validation, code: "FUTURE_BUSINESS_DAY", message: "不能日结未来的营业日")
        let harness = await ClosingHarness(preview: .clean) { await $0.failNextWrite(with: refusal) }
        await harness.model.appear()
        await harness.model.close()
        #expect(harness.toasts.current?.message == "不能日结未来的营业日")
        #expect(harness.model.uncertainWrite == nil)
        #expect(await harness.previewReads == 1)
        await harness.model.close()
        #expect(await harness.writes.map(\.key) == [Self.key(0), Self.key(1)])
    }

    @Test func `a second tap while a write runs sends nothing`() async {
        let harness = await ClosingHarness(preview: .clean) { await $0.holdWrites() }
        await harness.model.appear()
        let first = Task { await harness.model.close() }
        #expect(await harness.eventually { await harness.writes.count == 1 })
        #expect(harness.model.isWriting)
        await harness.model.close()
        await harness.server.releaseWrites()
        await first.value
        #expect(await harness.writes.count == 1)
        #expect(!harness.model.isWriting)
    }

    // MARK: Records

    @Test func `a warning's record opens in the editor and a save re-reads`() async {
        let harness = await ClosingHarness()
        await harness.model.appear()
        harness.model.openRecord(SampleData.ID.record(4))
        #expect(harness.model.editorRoute == .recordID(SampleData.ID.record(4), businessDate: SampleData.businessDate, isDayClosed: false))
        await harness.model.editorFinished(.saved(SampleData.meiRecords[3]))?.value
        #expect(harness.model.editorRoute == nil)
        #expect(await harness.previewReads == 2)
        harness.model.openRecord(SampleData.ID.record(4))
        #expect(harness.model.editorFinished(nil) == nil)
        #expect(harness.model.editorRoute == nil)
    }

    @Test func `a deleted record offers undo and re-reads; a closed day opens records as closed`() async {
        let closing = ActiveClosingSummary(
            id: "c1",
            cycleNo: 1,
            status: "CLOSED",
            isForced: false,
            version: 1,
            closedAt: ClosingHarness.now,
        )
        let harness = await ClosingHarness(preview: .sample(SampleData.closingWarnings, closing: closing))
        await harness.model.appear()
        harness.model.openRecord(SampleData.ID.record(4))
        #expect(harness.model.editorRoute == .recordID(SampleData.ID.record(4), businessDate: SampleData.businessDate, isDayClosed: true))
        await harness.model.editorFinished(.deleted(SampleData.meiRecords[3]))?.value
        #expect(harness.toasts.current?.message == tr("记工已删除"))
        #expect(await harness.previewReads == 2)
        #expect(harness.model.editorFinished(.cancelClosingRequested(SampleData.businessDate)) == nil)
    }

    @Test func `undo on the deletion toast restores the record at its version and re-reads`() async throws {
        let harness = await ClosingHarness()
        await harness.model.appear()
        let record = SampleData.meiRecords[3]
        await harness.model.editorFinished(.deleted(record))?.value
        let undo = try #require(harness.toasts.current?.undo)
        // The toast runs the action outside the model's dependency scope, as the toast host does.
        await undo.action()
        #expect(await harness.server.restored == [record.id: RestoreWorkRecordInput(version: record.version)])
        #expect(harness.toasts.current?.message == tr("删除已撤销"))
        #expect(await harness.previewReads == 3)
    }

    // MARK: Calendar marks

    @Test func `closing and cancelling drop the calendar's cached months, also when the result is unknown`() async throws {
        let harness = await ClosingHarness(preview: .clean)
        await harness.model.appear()
        try await harness.cacheMonth()
        await harness.model.reload()
        #expect(harness.hasCachedMonth)

        await harness.server.failNextWrite(with: .conflict("CLOSING_PREVIEW_STALE"))
        await harness.model.close()
        #expect(harness.hasCachedMonth)

        await harness.model.close()
        #expect(!harness.hasCachedMonth)

        try await harness.cacheMonth()
        await harness.server.failNextWrite(with: .networkDown)
        await harness.model.close()
        #expect(harness.model.uncertainWrite != nil)
        #expect(!harness.hasCachedMonth)
    }

    @Test func `settling cash keeps the calendar's cached months`() async throws {
        let harness = await ClosingHarness()
        await harness.model.appear()
        try await harness.cacheMonth()
        try await harness.model.settle(#require(harness.model.cash.value?.rows.first))
        #expect(harness.hasCachedMonth)
    }

    @Test func `a record saved, deleted, restored or left unconfirmed drops the calendar's cached months and re-reads`() async throws {
        let harness = await ClosingHarness()
        await harness.model.appear()
        let record = SampleData.meiRecords[3]
        for outcome in [RecordEditorOutcome.saved(record), .unresolved, .deleted(record)] {
            try await harness.cacheMonth()
            let reads = await harness.previewReads
            await harness.model.editorFinished(outcome)?.value
            #expect(!harness.hasCachedMonth)
            #expect(await harness.previewReads == reads + 1)
        }
        try await harness.cacheMonth()
        await harness.toasts.current?.undo?.action()
        #expect(!harness.hasCachedMonth)
    }

    static func key(_ index: Int) -> IdempotencyKey {
        IdempotencyKey(uuid: UUID(index))
    }
}
