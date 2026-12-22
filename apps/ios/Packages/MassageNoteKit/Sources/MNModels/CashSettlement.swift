import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/responses/settlements.ts: CashSettlementRow, CashSettlementResponse,
// PayrollPayoutTotals and DailyPayrollPayout.

/// Whether a member's cash for a day has been settled.
public enum CashSettlementStatus: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case unsettled = "UNSETTLED"
    case settled = "SETTLED"
    case unknown = "UNKNOWN"
}

/// A day's payroll payout split with the revision a settle request must echo. TypeScript's
/// `DailyPayrollPayout extends PayrollPayoutTotals` is one flat struct here.
public struct DailyPayrollPayout: Decodable, Sendable, Hashable {
    public var cashCents: Cents
    public var checkCents: Cents
    public var dailyCashCents: Cents
    public var legacyCents: Cents
    public var directCents: Cents
    public var revision: String

    public init(
        cashCents: Cents = 0,
        checkCents: Cents = 0,
        dailyCashCents: Cents = 0,
        legacyCents: Cents = 0,
        directCents: Cents = 0,
        revision: String,
    ) {
        self.cashCents = cashCents
        self.checkCents = checkCents
        self.dailyCashCents = dailyCashCents
        self.legacyCents = legacyCents
        self.directCents = directCents
        self.revision = revision
    }
}

/// One member's cash on a day: what was received, what the member keeps and the settlement state.
public struct CashSettlementRow: Decodable, Sendable, Hashable, Identifiable {
    public var payout: DailyPayrollPayout?
    public var dailySettlementEnabled: Bool?
    public var dailySettlementPayoutCents: Cents?
    public var additionalServiceWagePaidCents: Cents?
    public var nonCashTipPaidCents: Cents?
    public var membershipId: String
    public var displayName: String
    public var role: StoreRole
    public var cashServiceCents: Cents
    public var cashTipCents: Cents
    public var cashReceivedCents: Cents
    public var cashAllocatedServiceWageCents: Cents
    public var cashAcquiredServiceWageCents: Cents
    public var cashWageShortfallCents: Cents
    public var cashRetainedCents: Cents
    public var cashToSubmitToStoreCents: Cents
    public var status: CashSettlementStatus
    public var note: String
    public var settledBy: String?
    public var settledByDisplayName: String?
    public var settledAt: Date?
    public var version: Int
    public var settlementId: String?

    public var id: String { membershipId }

    public init(
        payout: DailyPayrollPayout? = nil,
        dailySettlementEnabled: Bool? = nil,
        dailySettlementPayoutCents: Cents? = nil,
        additionalServiceWagePaidCents: Cents? = nil,
        nonCashTipPaidCents: Cents? = nil,
        membershipId: String,
        displayName: String,
        role: StoreRole,
        cashServiceCents: Cents,
        cashTipCents: Cents,
        cashReceivedCents: Cents,
        cashAllocatedServiceWageCents: Cents,
        cashAcquiredServiceWageCents: Cents,
        cashWageShortfallCents: Cents,
        cashRetainedCents: Cents,
        cashToSubmitToStoreCents: Cents,
        status: CashSettlementStatus,
        note: String = "",
        settledBy: String? = nil,
        settledByDisplayName: String? = nil,
        settledAt: Date? = nil,
        version: Int,
        settlementId: String? = nil,
    ) {
        self.payout = payout
        self.dailySettlementEnabled = dailySettlementEnabled
        self.dailySettlementPayoutCents = dailySettlementPayoutCents
        self.additionalServiceWagePaidCents = additionalServiceWagePaidCents
        self.nonCashTipPaidCents = nonCashTipPaidCents
        self.membershipId = membershipId
        self.displayName = displayName
        self.role = role
        self.cashServiceCents = cashServiceCents
        self.cashTipCents = cashTipCents
        self.cashReceivedCents = cashReceivedCents
        self.cashAllocatedServiceWageCents = cashAllocatedServiceWageCents
        self.cashAcquiredServiceWageCents = cashAcquiredServiceWageCents
        self.cashWageShortfallCents = cashWageShortfallCents
        self.cashRetainedCents = cashRetainedCents
        self.cashToSubmitToStoreCents = cashToSubmitToStoreCents
        self.status = status
        self.note = note
        self.settledBy = settledBy
        self.settledByDisplayName = settledByDisplayName
        self.settledAt = settledAt
        self.version = version
        self.settlementId = settlementId
    }
}

/// `GET /stores/:storeId/cash-settlements/:date`: every member's cash row for the day.
public struct CashSettlementResponse: Decodable, Sendable, Hashable {
    public var storeId: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var rows: [CashSettlementRow]

    public init(storeId: String, businessDate: BusinessDate, rows: [CashSettlementRow] = []) {
        self.storeId = storeId
        self.businessDate = businessDate
        self.rows = rows
    }
}

// swiftlint:enable discouraged_optional_boolean
