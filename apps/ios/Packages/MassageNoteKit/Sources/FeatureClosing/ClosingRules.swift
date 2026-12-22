import MNCore
import MNModels
import MNSession
import MNStrings

/// The closing page's bottom action (tech spec 9.9 table; `finance-page-client.tsx:556-565`). Unlike
/// `HomeClosingAction`, a blocking check other than cash wins over unsettled cash, as on the web's finance page.
enum ClosingPageAction: Equatable {
    /// No blocking check: 日结 sends `{ force: false }`.
    case close
    /// Only member cash is unsettled: 日结 asks first, then sends `{ force: false, confirmUnsettledCash: true }`.
    case closeConfirmingCash
    /// Other blocking checks: 日结 is disabled with `reason` above it; 强制日结 asks for a reason.
    case blocked(reason: String)
    /// The day is closed: 取消日结 sends the active closing's `version` (nil: nothing to cancel).
    case cancel(version: Int?)

    init(_ preview: ClosingPreview) {
        if preview.isClosed {
            self = .cancel(version: preview.activeClosing?.version)
        } else if !ClosingRules.blockingRecordChecks(preview.warnings).isEmpty {
            self = .blocked(reason: ClosingRules.blockedReason(preview.warnings))
        } else if HomeClosingAction.hasUnsettledCash(preview.warnings) {
            self = .closeConfirmingCash
        } else {
            self = .close
        }
    }
}

/// The page's rules that are not money: how checks are ordered and worded, and which realtime changes matter.
enum ClosingRules {
    /// The checks the server runs (`apps/api/src/finance/closing-values.ts`), in the order a passed row lists them.
    static let knownChecks: [ClosingWarningCode] = [
        .pendingPayment, .tipMissing, .paymentMismatch, .endTimeMissing, .cashUnsettled,
    ]

    /// Blocking warnings other than unsettled cash (the finance page's `closingHasBlockingWarnings`).
    static func blockingRecordChecks(_ warnings: [ClosingWarning]) -> [ClosingWarning] {
        warnings.filter { $0.code != .cashUnsettled && HomeClosingAction.isBlocking($0) }
    }

    /// Design doc 5.5: what needs handling first, then reminders; the server's order otherwise.
    static func ordered(_ warnings: [ClosingWarning]) -> [ClosingWarning] {
        warnings.filter(HomeClosingAction.isBlocking) + warnings.filter { !HomeClosingAction.isBlocking($0) }
    }

    /// The known checks with no warning, shown together as one `无异常` row.
    static func passedChecks(_ warnings: [ClosingWarning]) -> [ClosingWarningCode] {
        let present = Set(warnings.map(\.code))
        return knownChecks.filter { !present.contains($0) }
    }

    /// The line above the disabled 日结 button. When every blocking record is waiting for payment (a pending record
    /// also has no tip), it says how many to check out, as the mockup does.
    static func blockedReason(_ warnings: [ClosingWarning]) -> String {
        let blocking = blockingRecordChecks(warnings)
        if let pending = blocking.first(where: { $0.code == .pendingPayment }) {
            let pendingIDs = Set(pending.recordIds)
            let onlyPending = blocking.allSatisfy { warning in
                warning.code == .pendingPayment || (!warning.recordIds.isEmpty && pendingIDs.isSuperset(of: warning.recordIds))
            }
            if onlyPending { return tr("还有 %d 笔待结账，结清后可日结。", pending.count) }
        }
        return tr("还有 %d 项检查未通过，处理后可日结。", blocking.count)
    }

    /// The page's realtime rule (tech spec 8.4: re-read unless board-independent), plus the web's narrowing
    /// (`finance-page-client.tsx` `cashAffected`): a work record of another day does not change this day.
    static func needsRefresh(after change: StoreChange, date: BusinessDate) -> Bool {
        guard isBoardRelated([change]) else { return false }
        if case let .entity(type, changedDate?, _) = change, type == "work_record" {
            return changedDate == date
        }
        return true
    }
}

/// Today's cash due and whether it is settled (tech spec 4.6; port of `isDailyCashSettled` and `dailyCashDueCents`
/// in `apps/web/lib/payroll-settlement.ts:10-17`, applied to a cash row as `cashDue` in
/// `apps/web/app/finance/closing-employee-table.tsx`).
nonisolated enum CashDue {
    /// Settled, and no configured payout is still due.
    static func isSettled(_ status: CashSettlementStatus, payout: DailyPayrollPayout?) -> Bool {
        status == .settled && (payout?.dailyCashCents ?? 0) == 0
    }

    /// A saved settlement covers the inherited wages; a configured payout can still be due after it.
    static func dueCents(_ status: CashSettlementStatus, inheritedCents: Cents, payout: DailyPayrollPayout?) -> Cents {
        (payout?.dailyCashCents ?? 0) + (status == .settled ? 0 : inheritedCents)
    }

    /// The wages a row owes under the inherited rule: the daily payout with daily settlement on, else the cash wage.
    static func inheritedCents(_ row: CashSettlementRow) -> Cents {
        row.dailySettlementEnabled == true ? row.dailySettlementPayoutCents ?? 0 : row.cashAllocatedServiceWageCents
    }

    static func dueCents(_ row: CashSettlementRow) -> Cents {
        dueCents(row.status, inheritedCents: inheritedCents(row), payout: row.payout)
    }

    static func isSettled(_ row: CashSettlementRow) -> Bool {
        isSettled(row.status, payout: row.payout)
    }

    /// What was handed over on a settled row. Nil with payout rules: the server books the configured part as paid
    /// payroll, so the row holds only the rest of it; the whole amount is `settledCashCents` of the member's statement.
    static func settledCents(_ row: CashSettlementRow) -> Cents? {
        row.payout == nil ? inheritedCents(row) : nil
    }

    /// What the due amount is made of. With daily settlement on it is all service wages plus card and gift card tips
    /// (`dailySettlementPayoutCents` in `cash-settlement-rows.ts`), not the cash wages.
    static func dueLabel(_ row: CashSettlementRow) -> String {
        if row.payout != nil { return tr("当天待发现金") }
        return row.dailySettlementEnabled == true ? tr("每日结清应发工资（不含现金小费）") : tr("现金大费工资")
    }

    /// Whether the row has an amount and a button: not the owner's, whose service income is only for the books (design
    /// doc 5.4), as on the owner's statement (`DayStatement.showsCashDue`).
    static func showsCashDue(_ row: CashSettlementRow) -> Bool {
        row.role != .owner
    }

    /// 今日应发: the employees' due amounts, added for the panel header and the 员工现金 check. Only these leave the
    /// drawer (`calculateCashChange` in `packages/domain/src/finance.ts`), so a manager's row is left out though it can be
    /// confirmed.
    static func totalDueCents(_ rows: [CashSettlementRow]) -> Cents {
        settleable(rows).reduce(0) { $0 + dueCents($1) }
    }

    /// The employees who still need 已结现金: the same people the server counts in `CASH_UNSETTLED`
    /// (`closing-values.ts`).
    static func settleable(_ rows: [CashSettlementRow]) -> [CashSettlementRow] {
        rows.filter { $0.role == .employee && !isSettled($0) && dueCents($0) > 0 }
    }
}
