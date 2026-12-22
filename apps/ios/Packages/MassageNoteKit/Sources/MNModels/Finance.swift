import Foundation
import MNCore

// Ported from packages/contracts/src/responses/finance.ts (FinanceTotals, EmployeeBalance, FinanceSummaryResponse)
// and the filter enums of financeQuerySchema in packages/contracts/src/finance.ts.

/// Which payments a finance summary counts.
public enum FinancePaymentMethod: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case all = "ALL"
    case cash = "CASH"
    case nonCash = "NON_CASH"
    case unknown = "UNKNOWN"
}

/// Which amounts a finance summary counts.
public enum FinanceAmountType: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case all = "ALL"
    case service = "SERVICE"
    case tip = "TIP"
    case unknown = "UNKNOWN"
}

/// Which records the finance reports count by their highlight mark.
public enum FinanceHighlightFilter: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case all = "ALL"
    case onlyHighlighted = "ONLY_HIGHLIGHTED"
    case excludeHighlighted = "EXCLUDE_HIGHLIGHTED"
    case unknown = "UNKNOWN"
}

/// The 26 totals every finance summary level (store, member, day) shares.
public struct FinanceTotals: Decodable, Sendable, Hashable {
    public var itemCount: Int
    public var recordCount: Int
    public var incompleteRecordCount: Int
    public var giftCardSaleCount: Int
    public var mainServiceAmountCents: Cents
    public var addonTotalCents: Cents
    public var grossFeeBaseCents: Cents
    public var discountTotalCents: Cents
    public var discountedFeePerformanceCents: Cents
    public var actualServiceCollectedCents: Cents
    public var cashServiceCents: Cents
    public var cardServiceCents: Cents
    public var giftCardServiceCents: Cents
    public var cashTipCents: Cents
    public var cardTipCents: Cents
    public var giftCardTipCents: Cents
    public var totalTipCents: Cents
    public var customerTotalPaidCents: Cents
    public var giftCardSaleCashCents: Cents
    public var giftCardSaleCardCents: Cents
    public var giftCardSalesAmountCents: Cents
    public var giftCardRedemptionCents: Cents
    public var storeIncomeCents: Cents
    public var totalLargeFeeWageCents: Cents
    public var employeeIncomeCents: Cents
    public var cashAcquiredServiceWageCents: Cents

    public init(
        itemCount: Int = 0,
        recordCount: Int = 0,
        incompleteRecordCount: Int = 0,
        giftCardSaleCount: Int = 0,
        mainServiceAmountCents: Cents = 0,
        addonTotalCents: Cents = 0,
        grossFeeBaseCents: Cents = 0,
        discountTotalCents: Cents = 0,
        discountedFeePerformanceCents: Cents = 0,
        actualServiceCollectedCents: Cents = 0,
        cashServiceCents: Cents = 0,
        cardServiceCents: Cents = 0,
        giftCardServiceCents: Cents = 0,
        cashTipCents: Cents = 0,
        cardTipCents: Cents = 0,
        giftCardTipCents: Cents = 0,
        totalTipCents: Cents = 0,
        customerTotalPaidCents: Cents = 0,
        giftCardSaleCashCents: Cents = 0,
        giftCardSaleCardCents: Cents = 0,
        giftCardSalesAmountCents: Cents = 0,
        giftCardRedemptionCents: Cents = 0,
        storeIncomeCents: Cents = 0,
        totalLargeFeeWageCents: Cents = 0,
        employeeIncomeCents: Cents = 0,
        cashAcquiredServiceWageCents: Cents = 0,
    ) {
        self.itemCount = itemCount
        self.recordCount = recordCount
        self.incompleteRecordCount = incompleteRecordCount
        self.giftCardSaleCount = giftCardSaleCount
        self.mainServiceAmountCents = mainServiceAmountCents
        self.addonTotalCents = addonTotalCents
        self.grossFeeBaseCents = grossFeeBaseCents
        self.discountTotalCents = discountTotalCents
        self.discountedFeePerformanceCents = discountedFeePerformanceCents
        self.actualServiceCollectedCents = actualServiceCollectedCents
        self.cashServiceCents = cashServiceCents
        self.cardServiceCents = cardServiceCents
        self.giftCardServiceCents = giftCardServiceCents
        self.cashTipCents = cashTipCents
        self.cardTipCents = cardTipCents
        self.giftCardTipCents = giftCardTipCents
        self.totalTipCents = totalTipCents
        self.customerTotalPaidCents = customerTotalPaidCents
        self.giftCardSaleCashCents = giftCardSaleCashCents
        self.giftCardSaleCardCents = giftCardSaleCardCents
        self.giftCardSalesAmountCents = giftCardSalesAmountCents
        self.giftCardRedemptionCents = giftCardRedemptionCents
        self.storeIncomeCents = storeIncomeCents
        self.totalLargeFeeWageCents = totalLargeFeeWageCents
        self.employeeIncomeCents = employeeIncomeCents
        self.cashAcquiredServiceWageCents = cashAcquiredServiceWageCents
    }
}

/// What the store owes a member, or has overpaid, up to the end of the range.
public struct EmployeeBalance: Decodable, Sendable, Hashable, Identifiable {
    public var membershipId: String
    public var displayName: String
    public var role: StoreRole
    public var excludedOwner: Bool
    public var cumulativeEmployeeIncomeCents: Cents
    public var settledCashAcquiredCents: Cents
    public var payrollPaidCents: Cents
    public var rawBalanceCents: Cents
    public var employerOwesCents: Cents
    public var overpaidCents: Cents

    public var id: String { membershipId }

    public init(
        membershipId: String,
        displayName: String,
        role: StoreRole,
        excludedOwner: Bool = false,
        cumulativeEmployeeIncomeCents: Cents = 0,
        settledCashAcquiredCents: Cents = 0,
        payrollPaidCents: Cents = 0,
        rawBalanceCents: Cents = 0,
        employerOwesCents: Cents = 0,
        overpaidCents: Cents = 0,
    ) {
        self.membershipId = membershipId
        self.displayName = displayName
        self.role = role
        self.excludedOwner = excludedOwner
        self.cumulativeEmployeeIncomeCents = cumulativeEmployeeIncomeCents
        self.settledCashAcquiredCents = settledCashAcquiredCents
        self.payrollPaidCents = payrollPaidCents
        self.rawBalanceCents = rawBalanceCents
        self.employerOwesCents = employerOwesCents
        self.overpaidCents = overpaidCents
    }
}

/// `GET /stores/:storeId/finance/summary`: the monthly page. The TypeScript intersections
/// (`FinanceTotals & { … }`) keep the shared totals in `totals`, read through, e.g. `summary.totals.recordCount`.
public struct FinanceSummaryResponse: Decodable, Sendable, Hashable {
    /// The filters the server applied, after defaults.
    public struct Filters: Decodable, Sendable, Hashable {
        @LenientBusinessDate public var dateFrom: BusinessDate
        @LenientBusinessDate public var dateTo: BusinessDate
        public var membershipIds: [String]
        public var paymentMethod: FinancePaymentMethod
        public var amountType: FinanceAmountType
        public var highlightFilter: FinanceHighlightFilter

        public init(
            dateFrom: BusinessDate,
            dateTo: BusinessDate,
            membershipIds: [String] = [],
            paymentMethod: FinancePaymentMethod = .all,
            amountType: FinanceAmountType = .all,
            highlightFilter: FinanceHighlightFilter = .all,
        ) {
            self.dateFrom = dateFrom
            self.dateTo = dateTo
            self.membershipIds = membershipIds
            self.paymentMethod = paymentMethod
            self.amountType = amountType
            self.highlightFilter = highlightFilter
        }
    }

    /// Per-visit averages. Visits and minutes are fractional counts, not money.
    public struct ServiceAverages: Decodable, Sendable, Hashable {
        public var dailyVisits: Double
        public var durationMinutes: Double?
        public var unitPriceCents: Cents?
        public var incomePerOrderCents: Cents?

        public init(dailyVisits: Double, durationMinutes: Double? = nil, unitPriceCents: Cents? = nil, incomePerOrderCents: Cents? = nil) {
            self.dailyVisits = dailyVisits
            self.durationMinutes = durationMinutes
            self.unitPriceCents = unitPriceCents
            self.incomePerOrderCents = incomePerOrderCents
        }
    }

    /// The store's totals for the range.
    @dynamicMemberLookup
    public struct Totals: Decodable, Sendable, Hashable {
        public var totals: FinanceTotals
        public var totalTurnoverCents: Cents
        public var averageRevenueCents: Cents?
        public var averageRevenueDayCount: Int
        public var ownerWorkerIncomeCents: Cents
        public var managerWorkerIncomeCents: Cents
        public var giftCardNetIncomeCents: Cents
        public var creditCardFeeCents: Cents
        public var totalIncomeCents: Cents
        public var payrollPaidWithinRangeCents: Cents
        public var settledCashAcquiredWithinRangeCents: Cents
        public var employerOwesCents: Cents
        public var overpaidCents: Cents

        public init(
            totals: FinanceTotals,
            totalTurnoverCents: Cents,
            averageRevenueCents: Cents? = nil,
            averageRevenueDayCount: Int,
            ownerWorkerIncomeCents: Cents = 0,
            managerWorkerIncomeCents: Cents = 0,
            giftCardNetIncomeCents: Cents = 0,
            creditCardFeeCents: Cents = 0,
            totalIncomeCents: Cents,
            payrollPaidWithinRangeCents: Cents = 0,
            settledCashAcquiredWithinRangeCents: Cents = 0,
            employerOwesCents: Cents = 0,
            overpaidCents: Cents = 0,
        ) {
            self.totals = totals
            self.totalTurnoverCents = totalTurnoverCents
            self.averageRevenueCents = averageRevenueCents
            self.averageRevenueDayCount = averageRevenueDayCount
            self.ownerWorkerIncomeCents = ownerWorkerIncomeCents
            self.managerWorkerIncomeCents = managerWorkerIncomeCents
            self.giftCardNetIncomeCents = giftCardNetIncomeCents
            self.creditCardFeeCents = creditCardFeeCents
            self.totalIncomeCents = totalIncomeCents
            self.payrollPaidWithinRangeCents = payrollPaidWithinRangeCents
            self.settledCashAcquiredWithinRangeCents = settledCashAcquiredWithinRangeCents
            self.employerOwesCents = employerOwesCents
            self.overpaidCents = overpaidCents
        }

        public init(from decoder: any Decoder) throws {
            totals = try FinanceTotals(from: decoder)
            let container = try decoder.container(keyedBy: CodingKeys.self)
            totalTurnoverCents = try container.decode(Cents.self, forKey: .totalTurnoverCents)
            averageRevenueCents = try container.decodeIfPresent(Cents.self, forKey: .averageRevenueCents)
            averageRevenueDayCount = try container.decode(Int.self, forKey: .averageRevenueDayCount)
            ownerWorkerIncomeCents = try container.decode(Cents.self, forKey: .ownerWorkerIncomeCents)
            managerWorkerIncomeCents = try container.decode(Cents.self, forKey: .managerWorkerIncomeCents)
            giftCardNetIncomeCents = try container.decode(Cents.self, forKey: .giftCardNetIncomeCents)
            creditCardFeeCents = try container.decode(Cents.self, forKey: .creditCardFeeCents)
            totalIncomeCents = try container.decode(Cents.self, forKey: .totalIncomeCents)
            payrollPaidWithinRangeCents = try container.decode(Cents.self, forKey: .payrollPaidWithinRangeCents)
            settledCashAcquiredWithinRangeCents = try container.decode(Cents.self, forKey: .settledCashAcquiredWithinRangeCents)
            employerOwesCents = try container.decode(Cents.self, forKey: .employerOwesCents)
            overpaidCents = try container.decode(Cents.self, forKey: .overpaidCents)
        }

        public subscript<Value>(dynamicMember keyPath: KeyPath<FinanceTotals, Value>) -> Value {
            totals[keyPath: keyPath]
        }

        private enum CodingKeys: String, CodingKey {
            case totalTurnoverCents, averageRevenueCents, averageRevenueDayCount, ownerWorkerIncomeCents
            case managerWorkerIncomeCents, giftCardNetIncomeCents, creditCardFeeCents, totalIncomeCents
            case payrollPaidWithinRangeCents, settledCashAcquiredWithinRangeCents, employerOwesCents, overpaidCents
        }
    }

    /// One member's totals for the range.
    @dynamicMemberLookup
    public struct Employee: Decodable, Sendable, Hashable, Identifiable {
        public var totals: FinanceTotals
        public var membershipId: String
        public var displayName: String
        public var role: StoreRole
        public var defaultCommissionBps: Int?
        public var hasDifferentItemCommission: Bool

        public var id: String { membershipId }

        public init(
            totals: FinanceTotals,
            membershipId: String,
            displayName: String,
            role: StoreRole,
            defaultCommissionBps: Int? = nil,
            hasDifferentItemCommission: Bool = false,
        ) {
            self.totals = totals
            self.membershipId = membershipId
            self.displayName = displayName
            self.role = role
            self.defaultCommissionBps = defaultCommissionBps
            self.hasDifferentItemCommission = hasDifferentItemCommission
        }

        public init(from decoder: any Decoder) throws {
            totals = try FinanceTotals(from: decoder)
            let container = try decoder.container(keyedBy: CodingKeys.self)
            membershipId = try container.decode(String.self, forKey: .membershipId)
            displayName = try container.decode(String.self, forKey: .displayName)
            role = try container.decode(StoreRole.self, forKey: .role)
            defaultCommissionBps = try container.decodeIfPresent(Int.self, forKey: .defaultCommissionBps)
            hasDifferentItemCommission = try container.decode(Bool.self, forKey: .hasDifferentItemCommission)
        }

        public subscript<Value>(dynamicMember keyPath: KeyPath<FinanceTotals, Value>) -> Value {
            totals[keyPath: keyPath]
        }

        private enum CodingKeys: String, CodingKey {
            case membershipId, displayName, role, defaultCommissionBps, hasDifferentItemCommission
        }
    }

    /// One day's totals in the range.
    @dynamicMemberLookup
    public struct Day: Decodable, Sendable, Hashable {
        public var totals: FinanceTotals
        public var businessDate: BusinessDate
        public var dailyTurnoverCents: Cents
        public var recentClosedRevenue: RecentClosedRevenue?
        public var totalIncomeCents: Cents

        public init(
            totals: FinanceTotals,
            businessDate: BusinessDate,
            dailyTurnoverCents: Cents,
            recentClosedRevenue: RecentClosedRevenue? = nil,
            totalIncomeCents: Cents,
        ) {
            self.totals = totals
            self.businessDate = businessDate
            self.dailyTurnoverCents = dailyTurnoverCents
            self.recentClosedRevenue = recentClosedRevenue
            self.totalIncomeCents = totalIncomeCents
        }

        public init(from decoder: any Decoder) throws {
            totals = try FinanceTotals(from: decoder)
            let container = try decoder.container(keyedBy: CodingKeys.self)
            businessDate = try container.decode(LenientBusinessDate.self, forKey: .businessDate).wrappedValue
            dailyTurnoverCents = try container.decode(Cents.self, forKey: .dailyTurnoverCents)
            recentClosedRevenue = try container.decodeIfPresent(RecentClosedRevenue.self, forKey: .recentClosedRevenue)
            totalIncomeCents = try container.decode(Cents.self, forKey: .totalIncomeCents)
        }

        public subscript<Value>(dynamicMember keyPath: KeyPath<FinanceTotals, Value>) -> Value {
            totals[keyPath: keyPath]
        }

        private enum CodingKeys: String, CodingKey {
            case businessDate, dailyTurnoverCents, recentClosedRevenue, totalIncomeCents
        }
    }

    /// One member's confirmed records plus the net of their handoff splits, as the personal closing counts them. The
    /// totals above also hold the wages of records waiting for payment and leave the splits out.
    public struct PersonalIncome: Decodable, Sendable, Hashable {
        public struct Day: Decodable, Sendable, Hashable {
            @LenientBusinessDate public var businessDate: BusinessDate
            public var totalIncomeCents: Cents

            public init(businessDate: BusinessDate, totalIncomeCents: Cents) {
                self.businessDate = businessDate
                self.totalIncomeCents = totalIncomeCents
            }
        }

        public var largeFeeWageCents: Cents
        public var tipCents: Cents
        public var handoffNetCents: Cents
        public var totalIncomeCents: Cents
        /// Days with income, also those with nothing but a handoff split.
        public var days: [Day]

        public init(largeFeeWageCents: Cents, tipCents: Cents, handoffNetCents: Cents, totalIncomeCents: Cents, days: [Day]) {
            self.largeFeeWageCents = largeFeeWageCents
            self.tipCents = tipCents
            self.handoffNetCents = handoffNetCents
            self.totalIncomeCents = totalIncomeCents
            self.days = days
        }
    }

    public var filters: Filters
    public var serviceAverages: ServiceAverages?
    public var totals: Totals
    public var employees: [Employee]
    public var days: [Day]
    public var balances: [EmployeeBalance]
    /// Only for a query of one member with every filter at `all`; nil also from a server older than 2.0.32.
    public var personalIncome: PersonalIncome?

    public init(
        filters: Filters,
        serviceAverages: ServiceAverages? = nil,
        totals: Totals,
        employees: [Employee] = [],
        days: [Day] = [],
        balances: [EmployeeBalance] = [],
        personalIncome: PersonalIncome? = nil,
    ) {
        self.filters = filters
        self.serviceAverages = serviceAverages
        self.totals = totals
        self.employees = employees
        self.days = days
        self.balances = balances
        self.personalIncome = personalIncome
    }
}
