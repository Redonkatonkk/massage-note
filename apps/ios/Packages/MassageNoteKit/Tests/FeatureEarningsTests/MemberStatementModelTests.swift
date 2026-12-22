import Dependencies
@testable import FeatureEarnings
import Foundation
import MNCore
import MNModels
import MNSession
import MNStrings
import MNTestSupport
import Testing

/// `MemberStatementModel` (tech spec 9.8 个人日结, 7.6): another member's statement, the 已结现金 / 取消已结现金
/// bodies of `employee-closing.tsx:83-96` and `employee-closing.test.tsx`, and the write outcomes.
struct MemberStatementModelTests {
    private static let day = SampleData.businessDate
    private static let mei = SampleData.ID.mei

    // MARK: Reads

    @Test func `the owner reads the member's statement and that member's month to date`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner)
        let model = harness.statement()
        await model.appear()
        #expect(await harness.previewReads == [EarningsHarness.read(Self.day)])
        #expect(await harness.summaryReads == 0)
        #expect(model.statement.value?.sourceRows.last?.monthToDateCents == 345_750)
        #expect(model.statement.value?.preview.employee.confirmedIncomeCents == 22300)
        #expect(model.loadedAt == SampleData.serverTime)

        await model.appear()
        #expect(await harness.previewReads.count == 1)
    }

    @Test func `realtime changes about the board read the statement again`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner)
        let model = harness.statement()
        await model.appear()
        let listening = Task { await model.observeChanges() }
        defer { listening.cancel() }
        await harness.settle()

        harness.context.changeBus.publish(.entity(type: "employee_settlement_share", businessDate: Self.day, revision: 3))
        await harness.settle()
        #expect(await harness.previewReads.count == 1)

        harness.context.changeBus.publish(.entity(type: "daily_cash_settlement", businessDate: nil, revision: 4))
        #expect(await harness.eventually { await harness.previewReads.count == 2 })
    }

    @Test func `a failed read shows the error inside the page`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner)
        await harness.server.failReads(with: .networkDown)
        let model = harness.statement()
        await model.appear()
        #expect(model.statement.error == .networkDown)
        #expect(!model.showsCashAction)
    }

    // MARK: Who sees the button

    @Test func `owners and managers get the cash button on a member's day with records`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner)
        let model = harness.statement()
        #expect(!model.showsCashAction)
        await model.appear()
        #expect(model.showsCashAction)
        #expect(!model.cashIsSettled)
    }

    @Test func `no cash button for an employee, on an empty day, or on the owner's statement`() async {
        let employee = EarningsHarness()
        let own = employee.statement()
        await own.appear()
        #expect(!own.showsCashAction)

        var empty = SampleData.meiEarnings
        empty.records = []
        let emptyDay = EarningsHarness(membership: EarningsHarness.owner, preview: empty)
        let emptyModel = emptyDay.statement()
        await emptyModel.appear()
        #expect(!emptyModel.showsCashAction)

        let ownerDay = EarningsHarness(membership: EarningsHarness.owner, preview: .owner)
        let ownerModel = ownerDay.statement(of: SampleData.ID.owner, name: "Helen")
        await ownerModel.appear()
        #expect(ownerModel.statementRole == .owner)
        #expect(ownerModel.statement.value?.showsCashDue == false)
        #expect(!ownerModel.showsCashAction)
    }

    // MARK: Settle and reopen

    /// `employee-closing.test.tsx`: "个人日结待发 $amount 时可手动结清和撤销" with the $190.00 payout.
    @Test func `settling sends the row's version, the settlement mode and the payout revision, reopening the version`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner, preview: .withPayout)
        await harness.server.afterWrite(preview: .settledWithPayout)
        let model = harness.statement()
        await model.appear()
        #expect(model.statement.value?.cash.shownCents == 19000)

        await model.performToggleCash(toasts: harness.toasts)
        let settle = SettleCashInput(dailySettlementEnabled: true, payoutRevision: "r1", version: 0)
        #expect(await harness.writes == [
            SentCashWrite(request: .settle(membershipID: Self.mei, settle), key: EarningsHarness.key(0)),
        ])
        #expect(model.cashIsSettled)
        #expect(model.statement.value?.cash.shownCents == 19000)
        #expect(model.confirmedWrites == 1)
        #expect(model.unconfirmedWrite == nil)
        #expect(await harness.previewReads.count == 2)

        await harness.server.afterWrite(preview: .withPayout)
        await model.performToggleCash(toasts: harness.toasts)
        #expect(await harness.writes.last == SentCashWrite(
            request: .reopen(membershipID: Self.mei, ReopenCashInput(version: 1)),
            key: EarningsHarness.key(1),
        ))
        #expect(!model.cashIsSettled)
        #expect(model.confirmedWrites == 2)
        #expect(harness.toasts.current == nil)
    }

    @Test func `without a payout or a settlement mode the settle body sends false and no revision`() async {
        var preview = SampleData.meiEarnings
        preview.dailySettlementEnabled = nil
        let harness = EarningsHarness(membership: EarningsHarness.owner, preview: preview)
        let model = harness.statement()
        await model.appear()
        await model.performToggleCash(toasts: harness.toasts)
        let settle = SettleCashInput(dailySettlementEnabled: false, payoutRevision: nil, version: 0)
        #expect(await harness.writes.map(\.request) == [.settle(membershipID: Self.mei, settle)])
    }

    // MARK: Outcomes (tech spec 7.6)

    @Test func `an uncertain write offers 重试, which resends the same request with the same key`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner, preview: .withPayout)
        await harness.server.failNextWrite(with: .networkDown)
        let model = harness.statement()
        await model.appear()

        await model.performToggleCash(toasts: harness.toasts)
        let first = SentCashWrite(
            request: .settle(membershipID: Self.mei, SettleCashInput(dailySettlementEnabled: true, payoutRevision: "r1", version: 0)),
            key: EarningsHarness.key(0),
        )
        #expect(model.unconfirmedWrite?.key == first.key)
        #expect(model.confirmedWrites == 0)
        #expect(harness.toasts.current == nil)
        // A tap on the main button does nothing while the result is unknown.
        await model.performToggleCash(toasts: harness.toasts)
        #expect(await harness.writes == [first])

        await harness.server.afterWrite(preview: .settledWithPayout)
        await model.performRetryCash(toasts: harness.toasts)
        #expect(await harness.writes == [first, first])
        #expect(model.unconfirmedWrite == nil)
        #expect(model.cashIsSettled)
        #expect(model.confirmedWrites == 1)
    }

    @Test func `an uncertain write that the re-read shows as done needs no retry`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner, preview: .withPayout)
        await harness.server.afterWrite(preview: .settledWithPayout)
        await harness.server.failNextWrite(with: .networkDown)
        let model = harness.statement()
        await model.appear()
        await model.performToggleCash(toasts: harness.toasts)
        #expect(model.unconfirmedWrite == nil)
        #expect(model.cashIsSettled)
        #expect(await harness.writes.count == 1)
    }

    @Test func `a 409 toasts the server's message and shows the latest statement without resending`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner, preview: .withPayout)
        let conflict = AppError.conflict("CASH_SETTLEMENT_VERSION_CONFLICT")
        await harness.server.failNextWrite(with: conflict)
        await harness.server.afterWrite(preview: .settledWithPayout)
        let model = harness.statement()
        await model.appear()

        await model.performToggleCash(toasts: harness.toasts)
        #expect(harness.toasts.current?.message == conflict.displayMessage)
        #expect(harness.toasts.current?.style == .error)
        #expect(model.unconfirmedWrite == nil)
        #expect(model.confirmedWrites == 0)
        #expect(await harness.writes.count == 1)
        #expect(await harness.previewReads.count == 2)
        #expect(model.statement.value?.preview == .settledWithPayout)
        #expect(model.cashIsSettled)
    }

    @Test func `a refused write keeps the page usable and a later tap uses a new key`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner)
        let refused = AppError(kind: .validation, code: "VALIDATION_FAILED", message: "bad")
        await harness.server.failNextWrite(with: refused)
        let model = harness.statement()
        await model.appear()
        await model.performToggleCash(toasts: harness.toasts)
        #expect(harness.toasts.current?.message == "bad")
        #expect(!model.isSaving)

        await model.performToggleCash(toasts: harness.toasts)
        #expect(await harness.writes.map(\.key) == [EarningsHarness.key(0), EarningsHarness.key(1)])
    }
}
