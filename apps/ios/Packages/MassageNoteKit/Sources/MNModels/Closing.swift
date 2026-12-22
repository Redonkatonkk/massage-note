import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/responses/settlements.ts: ClosingWarning, ClosingTotals,
// ClosingEmployeeTotals, ActiveClosingSummary, ClosingPreview, EmployeeClosingPreview, EmployeeClosingRecord.

/// A closing check. The contract types `code` as `string`; these are the codes the server sends
/// (apps/api/src/finance/closing-values.ts).
public enum ClosingWarningCode: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case pendingPayment = "PENDING_PAYMENT"
    case tipMissing = "TIP_MISSING"
    case paymentMismatch = "PAYMENT_MISMATCH"
    case manualPrice = "MANUAL_PRICE"
    case endTimeMissing = "END_TIME_MISSING"
    case cashUnsettled = "CASH_UNSETTLED"
    case unknown = "UNKNOWN"
}

/// One failed closing check with the records it is about (`recordIds` is empty for `CASH_UNSETTLED`).
public struct ClosingWarning: Decodable, Sendable, Hashable {
    public var code: ClosingWarningCode
    public var labelZh: String
    public var blocking: Bool?
    public var count: Int
    public var recordIds: [String]

    public init(code: ClosingWarningCode, labelZh: String, blocking: Bool? = nil, count: Int, recordIds: [String] = []) {
        self.code = code
        self.labelZh = labelZh
        self.blocking = blocking
        self.count = count
        self.recordIds = recordIds
    }
}

/// The whole store's totals of a closing preview.
public struct ClosingTotals: Decodable, Sendable, Hashable {
    public var cashChangeCents: Cents?
    public var itemCount: Int
    public var recordCount: Int
    public var grossFeeBaseCents: Cents
    public var discountTotalCents: Cents
    public var discountedFeePerformanceCents: Cents
    public var totalTipCents: Cents
    public var customerTotalPaidCents: Cents
    public var totalLargeFeeWageCents: Cents
    public var employeeIncomeCents: Cents
    public var incompleteRecordCount: Int
    public var giftCardSaleCount: Int
    public var giftCardSaleCashCents: Cents
    public var giftCardSaleCardCents: Cents
    public var giftCardSalesAmountCents: Cents
    public var giftCardRedemptionCents: Cents
    public var storeIncomeCents: Cents

    public init(
        cashChangeCents: Cents? = nil,
        itemCount: Int,
        recordCount: Int,
        grossFeeBaseCents: Cents,
        discountTotalCents: Cents,
        discountedFeePerformanceCents: Cents,
        totalTipCents: Cents,
        customerTotalPaidCents: Cents,
        totalLargeFeeWageCents: Cents,
        employeeIncomeCents: Cents,
        incompleteRecordCount: Int,
        giftCardSaleCount: Int,
        giftCardSaleCashCents: Cents,
        giftCardSaleCardCents: Cents,
        giftCardSalesAmountCents: Cents,
        giftCardRedemptionCents: Cents,
        storeIncomeCents: Cents,
    ) {
        self.cashChangeCents = cashChangeCents
        self.itemCount = itemCount
        self.recordCount = recordCount
        self.grossFeeBaseCents = grossFeeBaseCents
        self.discountTotalCents = discountTotalCents
        self.discountedFeePerformanceCents = discountedFeePerformanceCents
        self.totalTipCents = totalTipCents
        self.customerTotalPaidCents = customerTotalPaidCents
        self.totalLargeFeeWageCents = totalLargeFeeWageCents
        self.employeeIncomeCents = employeeIncomeCents
        self.incompleteRecordCount = incompleteRecordCount
        self.giftCardSaleCount = giftCardSaleCount
        self.giftCardSaleCashCents = giftCardSaleCashCents
        self.giftCardSaleCardCents = giftCardSaleCardCents
        self.giftCardSalesAmountCents = giftCardSalesAmountCents
        self.giftCardRedemptionCents = giftCardRedemptionCents
        self.storeIncomeCents = storeIncomeCents
    }
}

/// One member's totals of a closing preview: confirmed income split by cash and card.
public struct ClosingEmployeeTotals: Decodable, Sendable, Hashable, Identifiable {
    public var handoffEarnings: [HandoffEarning]?
    public var membershipId: String
    public var displayName: String
    public var role: StoreRole
    public var recordCount: Int
    public var grossFeeBaseCents: Cents
    public var discountTotalCents: Cents
    public var discountedFeePerformanceCents: Cents
    public var totalTipCents: Cents
    public var customerTotalPaidCents: Cents
    public var totalLargeFeeWageCents: Cents
    public var employeeIncomeCents: Cents
    public var incompleteRecordCount: Int
    public var cashToSubmitToStoreCents: Cents
    public var cashLargeFeeDividendCents: Cents
    public var cashTipDividendCents: Cents
    public var cardLargeFeeDividendCents: Cents
    public var cardTipDividendCents: Cents

    public var id: String { membershipId }

    public init(
        handoffEarnings: [HandoffEarning]? = nil,
        membershipId: String,
        displayName: String,
        role: StoreRole,
        recordCount: Int,
        grossFeeBaseCents: Cents,
        discountTotalCents: Cents,
        discountedFeePerformanceCents: Cents,
        totalTipCents: Cents,
        customerTotalPaidCents: Cents,
        totalLargeFeeWageCents: Cents,
        employeeIncomeCents: Cents,
        incompleteRecordCount: Int,
        cashToSubmitToStoreCents: Cents,
        cashLargeFeeDividendCents: Cents,
        cashTipDividendCents: Cents,
        cardLargeFeeDividendCents: Cents,
        cardTipDividendCents: Cents,
    ) {
        self.handoffEarnings = handoffEarnings
        self.membershipId = membershipId
        self.displayName = displayName
        self.role = role
        self.recordCount = recordCount
        self.grossFeeBaseCents = grossFeeBaseCents
        self.discountTotalCents = discountTotalCents
        self.discountedFeePerformanceCents = discountedFeePerformanceCents
        self.totalTipCents = totalTipCents
        self.customerTotalPaidCents = customerTotalPaidCents
        self.totalLargeFeeWageCents = totalLargeFeeWageCents
        self.employeeIncomeCents = employeeIncomeCents
        self.incompleteRecordCount = incompleteRecordCount
        self.cashToSubmitToStoreCents = cashToSubmitToStoreCents
        self.cashLargeFeeDividendCents = cashLargeFeeDividendCents
        self.cashTipDividendCents = cashTipDividendCents
        self.cardLargeFeeDividendCents = cardLargeFeeDividendCents
        self.cardTipDividendCents = cardTipDividendCents
    }
}

/// The closing in force for a day; `status` is the server's closing status (`CLOSED`).
public struct ActiveClosingSummary: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var cycleNo: Int
    public var status: String
    public var isForced: Bool
    /// The version `POST …/closings/:date/cancel` must echo.
    public var version: Int
    public var closedAt: Date

    public init(id: String, cycleNo: Int, status: String, isForced: Bool, version: Int, closedAt: Date) {
        self.id = id
        self.cycleNo = cycleNo
        self.status = status
        self.isForced = isForced
        self.version = version
        self.closedAt = closedAt
    }
}

/// `GET /stores/:storeId/closings/:date/preview`: the checks and totals before (or after) closing a day.
public struct ClosingPreview: Decodable, Sendable, Hashable {
    public var storeId: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var isClosed: Bool
    public var activeClosing: ActiveClosingSummary?
    public var hasWarnings: Bool
    public var warningCount: Int
    public var warnings: [ClosingWarning]
    public var employees: [ClosingEmployeeTotals]
    public var storeTotals: ClosingTotals

    public init(
        storeId: String,
        businessDate: BusinessDate,
        isClosed: Bool,
        activeClosing: ActiveClosingSummary? = nil,
        hasWarnings: Bool,
        warningCount: Int,
        warnings: [ClosingWarning] = [],
        employees: [ClosingEmployeeTotals] = [],
        storeTotals: ClosingTotals,
    ) {
        self.storeId = storeId
        self.businessDate = businessDate
        self.isClosed = isClosed
        self.activeClosing = activeClosing
        self.hasWarnings = hasWarnings
        self.warningCount = warningCount
        self.warnings = warnings
        self.employees = employees
        self.storeTotals = storeTotals
    }
}

/// One of a member's records on the earnings page. Income fields are nil while the record waits for payment.
public struct EmployeeClosingRecord: Decodable, Sendable, Hashable, Identifiable {
    /// An add-on's names.
    public struct Addon: Decodable, Sendable, Hashable {
        public var name: String
        public var shortName: String

        public init(name: String, shortName: String) {
            self.name = name
            self.shortName = shortName
        }
    }

    public var serviceSelected: Bool?
    public var isHighlighted: Bool?
    public var discountTotalCents: Cents?
    public var id: String
    /// `PENDING_PAYMENT` or `CONFIRMED`.
    public var status: WorkRecordStatus
    public var startAt: Date
    public var endAt: Date?
    public var serviceName: String
    public var serviceShortName: String
    public var addons: [Addon]
    public var grossFeeBaseCents: Cents
    public var cashServiceCents: Cents?
    public var cardServiceCents: Cents?
    public var giftCardServiceCents: Cents?
    public var cashTipCents: Cents?
    public var cardTipCents: Cents?
    public var giftCardTipCents: Cents?
    public var totalLargeFeeWageCents: Cents
    public var totalTipCents: Cents?
    public var employeeIncomeCents: Cents?

    public init(
        serviceSelected: Bool? = nil,
        isHighlighted: Bool? = nil,
        discountTotalCents: Cents? = nil,
        id: String,
        status: WorkRecordStatus,
        startAt: Date,
        endAt: Date? = nil,
        serviceName: String,
        serviceShortName: String,
        addons: [Addon] = [],
        grossFeeBaseCents: Cents,
        cashServiceCents: Cents? = nil,
        cardServiceCents: Cents? = nil,
        giftCardServiceCents: Cents? = nil,
        cashTipCents: Cents? = nil,
        cardTipCents: Cents? = nil,
        giftCardTipCents: Cents? = nil,
        totalLargeFeeWageCents: Cents,
        totalTipCents: Cents? = nil,
        employeeIncomeCents: Cents? = nil,
    ) {
        self.serviceSelected = serviceSelected
        self.isHighlighted = isHighlighted
        self.discountTotalCents = discountTotalCents
        self.id = id
        self.status = status
        self.startAt = startAt
        self.endAt = endAt
        self.serviceName = serviceName
        self.serviceShortName = serviceShortName
        self.addons = addons
        self.grossFeeBaseCents = grossFeeBaseCents
        self.cashServiceCents = cashServiceCents
        self.cardServiceCents = cardServiceCents
        self.giftCardServiceCents = giftCardServiceCents
        self.cashTipCents = cashTipCents
        self.cardTipCents = cardTipCents
        self.giftCardTipCents = giftCardTipCents
        self.totalLargeFeeWageCents = totalLargeFeeWageCents
        self.totalTipCents = totalTipCents
        self.employeeIncomeCents = employeeIncomeCents
    }
}

/// `GET /stores/:storeId/closings/:date/members/:membershipId/preview`: one member's day (the earnings page).
public struct EmployeeClosingPreview: Decodable, Sendable, Hashable {
    /// `DailyPayrollPayout & { legacyDailyCashCents, cashHandoffCents }`; payout fields read through, e.g. `payout.dailyCashCents`.
    @dynamicMemberLookup
    public struct Payout: Decodable, Sendable, Hashable {
        public var totals: DailyPayrollPayout
        public var legacyDailyCashCents: Cents
        public var cashHandoffCents: Cents

        public init(totals: DailyPayrollPayout, legacyDailyCashCents: Cents, cashHandoffCents: Cents) {
            self.totals = totals
            self.legacyDailyCashCents = legacyDailyCashCents
            self.cashHandoffCents = cashHandoffCents
        }

        public init(from decoder: any Decoder) throws {
            totals = try DailyPayrollPayout(from: decoder)
            let container = try decoder.container(keyedBy: CodingKeys.self)
            legacyDailyCashCents = try container.decode(Cents.self, forKey: .legacyDailyCashCents)
            cashHandoffCents = try container.decode(Cents.self, forKey: .cashHandoffCents)
        }

        public subscript<Value>(dynamicMember keyPath: KeyPath<DailyPayrollPayout, Value>) -> Value {
            totals[keyPath: keyPath]
        }

        private enum CodingKeys: String, CodingKey {
            case legacyDailyCashCents, cashHandoffCents
        }
    }

    /// The member's cash settlement state for the day.
    public struct CashSettlement: Decodable, Sendable, Hashable {
        public var settledCashCents: Cents?
        public var dailySettlementEnabled: Bool?
        public var status: CashSettlementStatus
        public var version: Int
        public var settledAt: Date?

        public init(
            settledCashCents: Cents? = nil,
            dailySettlementEnabled: Bool? = nil,
            status: CashSettlementStatus,
            version: Int,
            settledAt: Date? = nil,
        ) {
            self.settledCashCents = settledCashCents
            self.dailySettlementEnabled = dailySettlementEnabled
            self.status = status
            self.version = version
            self.settledAt = settledAt
        }
    }

    /// `ClosingEmployeeTotals & { confirmed… }`; the shared fields read through, e.g. `employee.cashTipDividendCents`.
    @dynamicMemberLookup
    public struct Employee: Decodable, Sendable, Hashable {
        public var totals: ClosingEmployeeTotals
        public var confirmedLargeFeeWageCents: Cents
        public var confirmedTipWageCents: Cents
        /// Paid records only (plus handoff shares); the big number on the earnings page.
        public var confirmedIncomeCents: Cents

        public init(
            totals: ClosingEmployeeTotals,
            confirmedLargeFeeWageCents: Cents,
            confirmedTipWageCents: Cents,
            confirmedIncomeCents: Cents,
        ) {
            self.totals = totals
            self.confirmedLargeFeeWageCents = confirmedLargeFeeWageCents
            self.confirmedTipWageCents = confirmedTipWageCents
            self.confirmedIncomeCents = confirmedIncomeCents
        }

        public init(from decoder: any Decoder) throws {
            totals = try ClosingEmployeeTotals(from: decoder)
            let container = try decoder.container(keyedBy: CodingKeys.self)
            confirmedLargeFeeWageCents = try container.decode(Cents.self, forKey: .confirmedLargeFeeWageCents)
            confirmedTipWageCents = try container.decode(Cents.self, forKey: .confirmedTipWageCents)
            confirmedIncomeCents = try container.decode(Cents.self, forKey: .confirmedIncomeCents)
        }

        public subscript<Value>(dynamicMember keyPath: KeyPath<ClosingEmployeeTotals, Value>) -> Value {
            totals[keyPath: keyPath]
        }

        private enum CodingKeys: String, CodingKey {
            case confirmedLargeFeeWageCents, confirmedTipWageCents, confirmedIncomeCents
        }
    }

    /// Confirmed income from the first of the month through one day, counted like `Employee.confirmedIncomeCents`
    /// (`DailySnapshotMonthToDate` in `packages/contracts/src/daily-snapshot.ts`).
    public struct MonthToDate: Decodable, Sendable, Hashable {
        @LenientBusinessDate public var dateFrom: BusinessDate
        @LenientBusinessDate public var dateTo: BusinessDate
        public var cashIncomeCents: Cents
        public var nonCashIncomeCents: Cents
        public var totalIncomeCents: Cents

        public init(
            dateFrom: BusinessDate,
            dateTo: BusinessDate,
            cashIncomeCents: Cents,
            nonCashIncomeCents: Cents,
            totalIncomeCents: Cents,
        ) {
            self.dateFrom = dateFrom
            self.dateTo = dateTo
            self.cashIncomeCents = cashIncomeCents
            self.nonCashIncomeCents = nonCashIncomeCents
            self.totalIncomeCents = totalIncomeCents
        }
    }

    /// Nil from a server older than 2.0.32.
    public var monthToDate: MonthToDate?
    public var handoffEarnings: [HandoffEarning]?
    public var payout: Payout?
    public var dailySettlementEnabled: Bool?
    public var dailySettlementPayoutCents: Cents?
    public var cashSettlement: CashSettlement
    public var storeId: String
    public var storeName: String
    public var storeTimezone: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var isClosed: Bool
    public var activeClosing: ActiveClosingSummary?
    public var hasWarnings: Bool
    public var warningCount: Int
    public var warnings: [ClosingWarning]
    public var employee: Employee
    public var records: [EmployeeClosingRecord]

    public init(
        monthToDate: MonthToDate? = nil,
        handoffEarnings: [HandoffEarning]? = nil,
        payout: Payout? = nil,
        dailySettlementEnabled: Bool? = nil,
        dailySettlementPayoutCents: Cents? = nil,
        cashSettlement: CashSettlement,
        storeId: String,
        storeName: String,
        storeTimezone: String,
        businessDate: BusinessDate,
        isClosed: Bool,
        activeClosing: ActiveClosingSummary? = nil,
        hasWarnings: Bool,
        warningCount: Int,
        warnings: [ClosingWarning] = [],
        employee: Employee,
        records: [EmployeeClosingRecord] = [],
    ) {
        self.monthToDate = monthToDate
        self.handoffEarnings = handoffEarnings
        self.payout = payout
        self.dailySettlementEnabled = dailySettlementEnabled
        self.dailySettlementPayoutCents = dailySettlementPayoutCents
        self.cashSettlement = cashSettlement
        self.storeId = storeId
        self.storeName = storeName
        self.storeTimezone = storeTimezone
        self.businessDate = businessDate
        self.isClosed = isClosed
        self.activeClosing = activeClosing
        self.hasWarnings = hasWarnings
        self.warningCount = warningCount
        self.warnings = warnings
        self.employee = employee
        self.records = records
    }
}

// swiftlint:enable discouraged_optional_boolean
