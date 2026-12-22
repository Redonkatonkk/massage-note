import Dependencies
@testable import FeatureClosing
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// `ClosingModel`'s cash writes (已结现金, 确认全部现金交接, 取消已结现金) and the reason sheet shared with
/// 强制日结: bodies, the kept reason, the in-sheet retry and the 409 path.
struct ClosingModelCashTests {
    private func settledGrace(version: Int = 3) -> CashSettlementRow {
        var row = SampleData.cashSettlements.rows[2]
        row.status = .settled
        row.version = version
        return row
    }

    // MARK: Bodies

    @Test func `settling cash echoes the row's version, daily settlement flag and payout revision`() async {
        var row = SampleData.cashSettlements.rows[0]
        row.version = 2
        row.dailySettlementEnabled = nil
        row.payout = DailyPayrollPayout(dailyCashCents: 500, revision: String(repeating: "b", count: 64))
        let harness = await ClosingHarness()
        await harness.model.appear()
        await harness.model.settle(row)
        let body = SettleCashInput(dailySettlementEnabled: false, payoutRevision: String(repeating: "b", count: 64), version: 2)
        #expect(await harness.writes.map(\.write) == [.settle(membershipID: SampleData.ID.mei, body)])
        #expect(harness.toasts.current?.message == tr("现金交接已确认"))
        #expect(await harness.cashReads == 2)
        #expect(await harness.previewReads == 2)
    }

    @Test func `settle all sends every row at its version`() async {
        var cash = SampleData.cashSettlements
        cash.rows[1].dailySettlementEnabled = true
        cash.rows[2] = settledGrace(version: 5)
        let harness = await ClosingHarness(cash: cash)
        await harness.model.appear()
        await harness.model.settleAll()
        let settlements = [
            SettleAllCashInput.Settlement(membershipId: SampleData.ID.mei, dailySettlementEnabled: false, version: 0),
            SettleAllCashInput.Settlement(membershipId: SampleData.ID.anna, dailySettlementEnabled: true, version: 0),
            SettleAllCashInput.Settlement(membershipId: SampleData.ID.grace, dailySettlementEnabled: false, version: 5),
        ]
        #expect(await harness.writes.map(\.write) == [.settleAll(SettleAllCashInput(settlements: settlements))])
        #expect(harness.toasts.current?.message == tr("全部现金交接已确认"))
    }

    /// The page leaves the owner out of what is due, but the server refuses a list that is not every row of the day.
    @Test func `settle all sends the owner's row too`() async throws {
        let cash = try Fixture.decode(CashSettlementResponse.self, "demo-cash-settlements")
        let harness = await ClosingHarness(cash: cash)
        await harness.model.appear()
        await harness.model.settleAll()
        let write = try #require(await harness.writes.first?.write)
        guard case let .settleAll(input) = write else {
            Issue.record("expected settle all")
            return
        }
        #expect(input.settlements.map(\.membershipId) == cash.rows.map(\.membershipId))
        #expect(cash.rows.contains { $0.role == .owner })
    }

    @Test func `settle all without cash rows sends nothing`() async {
        let harness = await ClosingHarness(cash: CashSettlementResponse(
            storeId: SampleData.ID.store,
            businessDate: SampleData.businessDate,
        ))
        await harness.model.appear()
        await harness.model.settleAll()
        #expect(await harness.writes.isEmpty)
    }

    @Test func `reopening cash needs a reason and sends the row's version`() async {
        let row = settledGrace()
        let harness = await ClosingHarness()
        await harness.model.appear()
        harness.model.beginReopen(row)
        #expect(harness.model.reasonPrompt == .reopen(row))
        await harness.model.submitReason()
        #expect(await harness.writes.isEmpty)
        harness.model.reason = " 记错了 "
        await harness.model.submitReason()
        let body = ReopenCashInput(version: 3, reason: "记错了")
        #expect(await harness.writes.map(\.write) == [.reopen(membershipID: SampleData.ID.grace, body)])
        #expect(harness.model.reasonPrompt == nil)
        #expect(harness.model.reason.isEmpty)
        #expect(harness.toasts.current?.message == tr("已撤销现金交接"))
    }

    // MARK: Reason sheet

    @Test func `the reason stays with its prompt and is cleared for another`() async {
        let harness = await ClosingHarness()
        await harness.model.appear()
        harness.model.beginForce()
        harness.model.reason = "停电"
        harness.model.dismissReasonPrompt()
        #expect(harness.model.reasonPrompt == nil)
        harness.model.beginForce()
        #expect(harness.model.reason == "停电")
        harness.model.dismissReasonPrompt()
        harness.model.beginReopen(settledGrace())
        #expect(harness.model.reason.isEmpty)
    }

    @Test func `a refused reason write keeps the sheet and the reason, the next send gets a new key`() async {
        let refusal = AppError(kind: .validation, code: "VALIDATION_FAILED", message: "原因太长")
        let harness = await ClosingHarness { await $0.failNextWrite(with: refusal) }
        await harness.model.appear()
        harness.model.beginForce()
        harness.model.reason = "停电"
        await harness.model.submitReason()
        #expect(harness.toasts.current?.message == "原因太长")
        #expect(harness.model.reasonPrompt == .force)
        #expect(harness.model.reason == "停电")
        #expect(harness.model.uncertainWrite == nil)
        #expect(await harness.previewReads == 1)
        await harness.model.submitReason()
        #expect(await harness.writes.map(\.key) == [ClosingModelTests.key(0), ClosingModelTests.key(1)])
        #expect(harness.model.reasonPrompt == nil)
    }

    @Test func `an unknown result keeps the sheet and retries the same body with the same key`() async throws {
        let harness = await ClosingHarness { await $0.failNextWrite(with: .networkDown) }
        await harness.model.appear()
        harness.model.beginForce()
        harness.model.reason = "停电"
        await harness.model.submitReason()
        #expect(harness.model.reasonPrompt == .force)
        let pending = try #require(harness.model.uncertainWrite)
        #expect(!harness.model.canSubmitReason)
        harness.model.reason = "改了原因"
        await harness.model.retry(pending)
        let writes = await harness.writes
        let body = CloseBusinessDayInput(force: true, forceReason: "停电")
        #expect(writes.map(\.write) == [.close(body), .close(body)])
        #expect(writes.map(\.key) == [ClosingModelTests.key(0), ClosingModelTests.key(0)])
        #expect(harness.model.reasonPrompt == nil)
        #expect(harness.model.uncertainWrite == nil)
    }

    @Test func `closing the sheet after an unknown result drops the retry`() async {
        let harness = await ClosingHarness { await $0.failNextWrite(with: .networkDown) }
        await harness.model.appear()
        harness.model.beginReopen(settledGrace())
        harness.model.reason = "记错了"
        await harness.model.submitReason()
        #expect(harness.model.uncertainWrite != nil)
        harness.model.dismissReasonPrompt()
        #expect(harness.model.uncertainWrite == nil)
        #expect(harness.model.reasonPrompt == nil)
    }

    // MARK: Conflicts

    @Test func `a version conflict shows the server's row at once, closes the sheet and re-reads`() async throws {
        let latest = try LatestCopy.meiCashRow()
        let harness = await ClosingHarness {
            await $0.failNextWrite(with: .conflict("CASH_SETTLEMENT_VERSION_CONFLICT", latest: latest))
        }
        await harness.model.appear()
        await harness.server.set(cash: .failure(.networkDown))
        var row = SampleData.cashSettlements.rows[0]
        row.status = .settled
        harness.model.beginReopen(row)
        harness.model.reason = "记错了"
        await harness.model.submitReason()
        #expect(harness.toasts.current?.message == "conflict CASH_SETTLEMENT_VERSION_CONFLICT")
        #expect(harness.model.reasonPrompt == nil)
        #expect(harness.model.reason == "记错了")
        let mei = try #require(harness.model.cash.value?.rows.first)
        #expect(mei.version == 2)
        #expect(mei.payout?.dailyCashCents == 3000)
        #expect(await harness.cashReads == 2)
        #expect(await harness.writes.count == 1)
    }

    @Test func `a conflict without a usable copy re-reads the page`() async {
        let harness = await ClosingHarness {
            await $0.failNextWrite(with: .conflict("CASH_SETTLEMENT_VERSION_CONFLICT", latest: Data("{}".utf8)))
        }
        await harness.model.appear()
        await harness.model.settle(SampleData.cashSettlements.rows[0])
        #expect(harness.model.cash.value == SampleData.cashSettlements)
        #expect(await harness.previewReads == 2)
        #expect(await harness.cashReads == 2)
    }
}
