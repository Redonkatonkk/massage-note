@testable import FeatureEarnings
import MNCore
import MNModels
import MNTestSupport
import Testing

/// Port of `isDailyCashSettled` / `dailyCashDueCents` (`apps/web/lib/payroll-settlement.ts`) and the cash line of
/// `apps/web/app/employee-closing.tsx:165-171`, with the amounts of `employee-closing.test.tsx`.
struct DailyCashTests {
    /// `employee-closing.test.tsx`: "个人日结待发 $amount 时可手动结清和撤销" before settling.
    @Test(arguments: [(13000, 6000, 19000), (0, 0, 0)])
    func `unsettled day owes the configured daily cash plus the inherited wages`(daily: Cents, legacy: Cents, due: Cents) {
        #expect(DailyCash.dueCents(.unsettled, inheritedCents: legacy, payoutDailyCashCents: daily) == due)
        #expect(!DailyCash.isSettled(.unsettled, payoutDailyCashCents: daily))
    }

    @Test func `a saved settlement covers the inherited wages but not daily cash configured later`() {
        #expect(DailyCash.dueCents(.settled, inheritedCents: 6000, payoutDailyCashCents: 13000) == 13000)
        #expect(!DailyCash.isSettled(.settled, payoutDailyCashCents: 13000))
        #expect(DailyCash.dueCents(.settled, inheritedCents: 6000, payoutDailyCashCents: 0) == 0)
        #expect(DailyCash.isSettled(.settled, payoutDailyCashCents: 0))
        #expect(DailyCash.isSettled(.settled, payoutDailyCashCents: nil))
    }

    @Test func `without a payout nothing configured is due`() {
        #expect(DailyCash.dueCents(.unsettled, inheritedCents: 3000, payoutDailyCashCents: nil) == 3000)
        #expect(DailyCash.dueCents(.unknown, inheritedCents: 3000, payoutDailyCashCents: nil) == 3000)
        #expect(!DailyCash.isSettled(.unknown, payoutDailyCashCents: nil))
    }

    @Test func `on Mei's day with settlement off the cash service-fee wages are due`() {
        let cash = CashHandoff(SampleData.meiEarnings)
        #expect(cash == CashHandoff.expected(inherited: 3000, due: 3000, settled: false, shown: 3000))
    }

    @Test func `daily settlement on without a payout hands over the daily-settlement payout`() {
        var preview = SampleData.meiEarnings
        preview.dailySettlementEnabled = true
        #expect(CashHandoff(preview).inheritedCents == 19300)
        preview.dailySettlementPayoutCents = nil
        #expect(CashHandoff(preview).inheritedCents == 0)
    }

    /// The web test's payout: `dailyCashCents` 13000 and `legacyDailyCashCents` 6000 show $190.00; once settled the
    /// server zeroes the daily cash and the line shows the settled amount.
    @Test func `payout amounts take over, and the settled amount shows once settled`() {
        var preview = SampleData.meiEarnings
        preview.dailySettlementEnabled = true
        preview.payout = .init(
            totals: DailyPayrollPayout(cashCents: 13000, dailyCashCents: 13000, legacyCents: 6000, directCents: 2000, revision: "r1"),
            legacyDailyCashCents: 6000,
            cashHandoffCents: 10000,
        )
        #expect(CashHandoff(preview) == CashHandoff.expected(inherited: 6000, due: 19000, settled: false, shown: 19000))

        preview.payout?.totals.dailyCashCents = 0
        preview.cashSettlement = .init(settledCashCents: 19000, status: .settled, version: 1)
        #expect(CashHandoff(preview) == CashHandoff.expected(inherited: 6000, due: 0, settled: true, shown: 19000))

        preview.cashSettlement.settledCashCents = nil
        #expect(CashHandoff(preview).shownCents == 6000)
    }

    @Test func `settled fixture with daily cash configured afterwards is still due`() throws {
        let preview = try Fixture.decode(EmployeeClosingPreview.self, "member-closing-preview")
        let cash = CashHandoff(preview)
        #expect(cash == CashHandoff.expected(inherited: 0, due: 3000, settled: false, shown: 3000))
    }
}

extension CashHandoff {
    static func expected(inherited: Cents, due: Cents, settled: Bool, shown: Cents) -> CashHandoff {
        var cash = CashHandoff(SampleData.meiEarnings)
        cash.inheritedCents = inherited
        cash.dueCents = due
        cash.isSettled = settled
        cash.shownCents = shown
        return cash
    }
}
