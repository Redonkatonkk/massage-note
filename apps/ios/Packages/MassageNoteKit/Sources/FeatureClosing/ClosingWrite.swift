import MNCore
import MNModels
import MNStrings

/// One write of the closing page, with the body the server receives (tech spec 9.9).
enum ClosingWrite: Equatable, Sendable {
    /// `POST …/closings/:date`.
    case close(CloseBusinessDayInput)
    /// `POST …/closings/:date/cancel`.
    case cancel(CancelBusinessDayClosingInput)
    /// `POST …/cash-settlements/:date/:membershipId/settle`.
    case settle(membershipID: String, SettleCashInput)
    /// `POST …/cash-settlements/:date/settle-all`.
    case settleAll(SettleAllCashInput)
    /// `POST …/cash-settlements/:date/:membershipId/reopen`.
    case reopen(membershipID: String, ReopenCashInput)

    /// The success toast (the web's notices; tech spec 9.9 for closing).
    var successMessage: String {
        switch self {
        case .close: tr("已日结")
        case .cancel: tr("已取消日结，可以继续修改记工")
        case .settle: tr("现金交接已确认")
        case .settleAll: tr("全部现金交接已确认")
        case .reopen: tr("已撤销现金交接")
        }
    }

    /// Moves the day between the calendar's open and closed marks (`StoreContext.calendar`).
    var changesCalendar: Bool {
        switch self {
        case .close, .cancel: true
        case .settle, .settleAll, .reopen: false
        }
    }

    /// Sent from the reason sheet (强制日结, 取消已结现金).
    var carriesReason: Bool {
        switch self {
        case let .close(input): input.force
        case .reopen: true
        case .cancel, .settle, .settleAll: false
        }
    }
}

/// A write that asks for a reason first, in a sheet: 强制日结 (`finance-page-client.tsx` `closeBusinessDay("force")`)
/// and 取消已结现金 (`toggleCash` on a settled row).
enum ClosingReasonPrompt: Identifiable, Equatable, Sendable {
    /// 强制日结 while other checks block a normal closing.
    case force
    /// 取消已结现金 for one member's settled row, at the row's version.
    case reopen(CashSettlementRow)

    var id: String {
        switch self {
        case .force: "force"
        case let .reopen(row): "reopen-\(row.membershipId)"
        }
    }

    /// The write the trimmed `reason` sends.
    func write(reason: String) -> ClosingWrite {
        switch self {
        case .force:
            .close(CloseBusinessDayInput(force: true, forceReason: reason))
        case let .reopen(row):
            .reopen(membershipID: row.membershipId, ReopenCashInput(version: row.version, reason: reason))
        }
    }
}

/// A write whose result is unknown (tech spec 7.6): offered again with the same idempotency key and body.
struct UncertainWrite: Equatable, Sendable {
    let write: ClosingWrite
    let key: IdempotencyKey
    let error: AppError
}

/// The server codes that mean the preview the user acted on is out of date (tech spec 9.9). Both come with HTTP 409
/// and the day's fresh preview as `latestResource` (`apps/api/src/finance/closings.service.ts`).
enum ClosingErrorCode {
    static let warningsRequireForce = "CLOSING_WARNINGS_REQUIRE_FORCE"
    static let unsettledCashRequiresConfirmation = "CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION"
}
