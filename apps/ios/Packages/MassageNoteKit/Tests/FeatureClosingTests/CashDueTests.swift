@testable import FeatureClosing
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// Today's cash due and settled state (tech spec 4.6): `isDailyCashSettled` and `dailyCashDueCents` of
/// `apps/web/lib/payroll-settlement.ts`, with the amount cases of `apps/web/app/finance/closing-employee-table.test.tsx`.
struct CashDueTests {
    /// The web test's `cashRow`: $100 cash service, $60 of it the member's wage.
    private func cashRow(_ id: String, _ status: CashSettlementStatus = .unsettled) -> CashSettlementRow {
        CashSettlementRow(
            membershipId: id,
            displayName: id,
            role: .employee,
            cashServiceCents: 10000,
            cashTipCents: 1000,
            cashReceivedCents: 11000,
            cashAllocatedServiceWageCents: 6000,
            cashAcquiredServiceWageCents: 6000,
            cashWageShortfallCents: 0,
            cashRetainedCents: 7000,
            cashToSubmitToStoreCents: 4000,
            status: status,
            note: "测试备注",
            settledBy: "manager",
            settledByDisplayName: "测试经理",
            version: 1,
            settlementId: "cash-id",
        )
    }

    private func payout(dailyCash: Cents, legacy: Cents = 0) -> DailyPayrollPayout {
        DailyPayrollPayout(
            cashCents: dailyCash,
            dailyCashCents: dailyCash,
            legacyCents: legacy,
            revision: String(repeating: "a", count: 64),
        )
    }

    /// `closing-employee-table.test.tsx`: 「按员工 ID 匹配现金金额，保留两种状态与展开明细」 (the amounts and states; the
    /// details disclosure is markup)
    @Test func `cash amounts follow the member's row in both states`() {
        let settled = cashRow("second", .settled)
        let open = cashRow("first")
        #expect(CashDue.isSettled(settled))
        #expect(CashDue.dueCents(settled) == 0)
        #expect(!CashDue.isSettled(open))
        #expect(CashDue.dueCents(open) == 6000)
    }

    /// `closing-employee-table.test.tsx`: 「全部结清或没有员工时禁用批量结清」
    @Test func `settle all is off when everyone is settled or there is no one`() {
        #expect(CashDue.settleable([cashRow("first", .settled)]).isEmpty)
        #expect(CashDue.settleable([]).isEmpty)
        #expect(CashDue.settleable([cashRow("first"), cashRow("second", .settled)]).map(\.membershipId) == ["first"])
    }

    /// `closing-employee-table.test.tsx`: 「旧交接还有待发现金时保留一键确认，付清后显示现金已日结」
    @Test func `an old handoff with payout still due stays settleable, then shows settled`() {
        var row = cashRow("first", .settled)
        row.payout = payout(dailyCash: 2500)
        #expect(CashDue.dueCents(row) == 2500)
        #expect(!CashDue.isSettled(row))
        #expect(CashDue.settleable([row]).count == 1)
        row.payout = payout(dailyCash: 0)
        #expect(CashDue.isSettled(row))
        #expect(CashDue.dueCents(row) == 0)
    }

    /// `closing-employee-table.test.tsx`: 「员工和管理端合并原规则与配置项的待发金额，已交接的原规则工资不重复计算」
    @Test func `the due amount adds the payout to the inherited wages, which a handoff covers`() {
        var row = cashRow("first")
        row.dailySettlementEnabled = true
        row.dailySettlementPayoutCents = 4701
        row.payout = DailyPayrollPayout(cashCents: 2402, dailyCashCents: 2402, legacyCents: 4701, revision: "r")
        #expect(CashDue.dueCents(row) == 7103)
        row.status = .settled
        #expect(CashDue.dueCents(row) == 2402)
    }

    @Test func `daily settlement uses its payout, otherwise the cash wage; an unknown status is not settled`() {
        var row = cashRow("first")
        row.dailySettlementEnabled = true
        row.dailySettlementPayoutCents = nil
        #expect(CashDue.inheritedCents(row) == 0)
        row.dailySettlementEnabled = false
        #expect(CashDue.inheritedCents(row) == 6000)
        row.status = .unknown
        #expect(!CashDue.isSettled(row))
        #expect(CashDue.dueCents(row) == 6000)
    }

    // MARK: What a row shows

    @Test func `a settled row shows what was handed over, and no amount when payout rules paid part of it as payroll`() {
        var row = cashRow("first", .settled)
        #expect(CashDue.settledCents(row) == 6000)
        // The configured cash wage: the server zeroes the row's wage and, once paid, the payout's daily cash.
        row.cashAllocatedServiceWageCents = 0
        row.payout = payout(dailyCash: 0)
        #expect(CashDue.isSettled(row))
        #expect(CashDue.settledCents(row) == nil)
    }

    @Test func `the label names what the due amount is made of`() {
        var row = cashRow("first")
        #expect(CashDue.dueLabel(row) == tr("现金大费工资"))
        row.dailySettlementEnabled = true
        row.dailySettlementPayoutCents = 19300
        #expect(CashDue.dueLabel(row) == tr("每日结清应发工资（不含现金小费）"))
        row.payout = payout(dailyCash: 2500)
        #expect(CashDue.dueLabel(row) == tr("当天待发现金"))
    }

    // MARK: Who counts

    /// The demo day: four employees and the owner Alex, who has $81.00 of cash service wages of his own.
    @Test func `the owner's own wages are neither due nor unsettled`() throws {
        let rows = try Fixture.decode(CashSettlementResponse.self, "demo-cash-settlements").rows
        #expect(rows.count == 5)
        #expect(CashDue.totalDueCents(rows) == 55575)
        #expect(CashDue.settleable(rows).map(\.displayName) == ["Anna", "Mia", "David", "Lily"])
        #expect(rows.filter { !CashDue.showsCashDue($0) }.map(\.displayName) == ["Alex"])
    }

    /// `CASH_UNSETTLED` and the drawer leave managers out, but a manager's cash can still be confirmed.
    @Test func `a manager keeps the amount and the button but is not counted`() {
        var manager = cashRow("manager")
        manager.role = .manager
        let rows = [manager, cashRow("first")]
        #expect(CashDue.showsCashDue(manager))
        #expect(CashDue.dueCents(manager) == 6000)
        #expect(CashDue.totalDueCents(rows) == 6000)
        #expect(CashDue.settleable(rows).map(\.membershipId) == ["first"])
    }

    @Test func `the sample day owes Mei and Grace thirty dollars each`() {
        let rows = SampleData.cashSettlements.rows
        #expect(rows.map(CashDue.dueCents) == [3000, 0, 3000])
        #expect(CashDue.totalDueCents(rows) == 6000)
        #expect(CashDue.settleable(rows).map(\.displayName) == ["Mei Lin", "Grace Wu"])
    }
}
