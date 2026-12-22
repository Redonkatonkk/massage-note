import MNCore
import MNModels

/// Today's cash for a member and whether it was handed over (tech spec 4.6, 9.8). Port of `isDailyCashSettled` and
/// `dailyCashDueCents` in `apps/web/lib/payroll-settlement.ts:10-17`. The payout's `dailyCashCents` is passed
/// alone because the closing page's `CashSettlementRow` carries the same field.
nonisolated enum DailyCash {
    /// `isDailyCashSettled`: the day is settled and no configured daily cash is still due.
    static func isSettled(_ status: CashSettlementStatus, payoutDailyCashCents: Cents?) -> Bool {
        status == .settled && (payoutDailyCashCents ?? 0) == 0
    }

    /// `dailyCashDueCents`: a saved settlement covers the inherited wages, but amounts configured later (the
    /// payout's `dailyCashCents`) can still be due.
    static func dueCents(_ status: CashSettlementStatus, inheritedCents: Cents, payoutDailyCashCents: Cents?) -> Cents {
        (payoutDailyCashCents ?? 0) + (status == .settled ? 0 : inheritedCents)
    }
}

/// The cash line of a member's day statement, as `apps/web/app/employee-closing.tsx:57` and `:165-171` work it out.
/// Nothing here adds money except `dailyCashDueCents` above.
nonisolated struct CashHandoff: Equatable, Sendable {
    /// The cash wages the old rules hand over (`legacyDue`): the payout's `legacyDailyCashCents`; without a payout,
    /// the daily-settlement payout when daily settlement is on, else the member's cash service-fee wages.
    var inheritedCents: Cents
    /// `dailyCashDueCents`.
    var dueCents: Cents
    /// `isDailyCashSettled`.
    var isSettled: Bool
    /// The amount on the page: what was settled once settled (`settledCashCents`, else the inherited amount), else
    /// what is due.
    var shownCents: Cents

    init(_ preview: EmployeeClosingPreview) {
        let payoutDailyCash = preview.payout?.dailyCashCents
        let status = preview.cashSettlement.status
        let inherited = preview.payout?.legacyDailyCashCents
            ?? (preview.dailySettlementEnabled == true
                ? preview.dailySettlementPayoutCents ?? 0
                : preview.employee.cashLargeFeeDividendCents)
        let settled = DailyCash.isSettled(status, payoutDailyCashCents: payoutDailyCash)
        let due = DailyCash.dueCents(status, inheritedCents: inherited, payoutDailyCashCents: payoutDailyCash)
        inheritedCents = inherited
        dueCents = due
        isSettled = settled
        shownCents = settled ? preview.cashSettlement.settledCashCents ?? inherited : due
    }
}
