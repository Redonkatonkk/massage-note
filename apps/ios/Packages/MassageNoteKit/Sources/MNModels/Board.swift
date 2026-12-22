import Foundation
import MNCore

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Ported from packages/contracts/src/responses/boards.ts, plus Worker-only board responses
// (open-work-dates, apply-weekly-dispatch, row hide) described where they are declared.

/// New, returning and unmarked customer counts of a day.
public struct CustomerTypeCounts: Decodable, Sendable, Hashable {
    public var newCount: Int
    public var returningCount: Int
    public var unmarkedCount: Int

    public init(newCount: Int, returningCount: Int, unmarkedCount: Int) {
        self.newCount = newCount
        self.returningCount = returningCount
        self.unmarkedCount = unmarkedCount
    }
}

/// Totals of one board row, or (inside `BoardResponse.Statistics`) of the whole day.
public struct BoardStatistics: Decodable, Sendable, Hashable {
    public var recordCount: Int
    public var grossFeeBaseCents: Cents
    public var discountTotalCents: Cents
    public var discountedFeePerformanceCents: Cents
    public var totalTipCents: Cents
    public var totalLargeFeeWageCents: Cents
    public var employeeIncomeCents: Cents
    public var giftCardSaleCount: Int
    public var giftCardCashCents: Cents
    public var giftCardCardCents: Cents
    public var giftCardSalesAmountCents: Cents
    public var giftCardRedemptionCents: Cents
    public var storeIncomeCents: Cents

    public init(
        recordCount: Int,
        grossFeeBaseCents: Cents,
        discountTotalCents: Cents,
        discountedFeePerformanceCents: Cents,
        totalTipCents: Cents,
        totalLargeFeeWageCents: Cents,
        employeeIncomeCents: Cents,
        giftCardSaleCount: Int,
        giftCardCashCents: Cents,
        giftCardCardCents: Cents,
        giftCardSalesAmountCents: Cents,
        giftCardRedemptionCents: Cents,
        storeIncomeCents: Cents,
    ) {
        self.recordCount = recordCount
        self.grossFeeBaseCents = grossFeeBaseCents
        self.discountTotalCents = discountTotalCents
        self.discountedFeePerformanceCents = discountedFeePerformanceCents
        self.totalTipCents = totalTipCents
        self.totalLargeFeeWageCents = totalLargeFeeWageCents
        self.employeeIncomeCents = employeeIncomeCents
        self.giftCardSaleCount = giftCardSaleCount
        self.giftCardCashCents = giftCardCashCents
        self.giftCardCardCents = giftCardCardCents
        self.giftCardSalesAmountCents = giftCardSalesAmountCents
        self.giftCardRedemptionCents = giftCardRedemptionCents
        self.storeIncomeCents = storeIncomeCents
    }
}

/// A clock-in of one member.
public struct Shift: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var membershipId: String
    public var clockInAt: Date
    public var clockOutAt: Date?
    public var version: Int

    public init(id: String, membershipId: String, clockInAt: Date, clockOutAt: Date? = nil, version: Int) {
        self.id = id
        self.membershipId = membershipId
        self.clockInAt = clockInAt
        self.clockOutAt = clockOutAt
        self.version = version
    }
}

/// A row's place on the board. The contract types it `string | number`; the Worker sends a decimal string
/// such as `"2"` or `"1.5"`. Compares by numeric value.
public struct BoardPosition: Decodable, Sendable, Hashable, Comparable, CustomStringConvertible {
    public var rawValue: String

    public init(_ rawValue: String) {
        self.rawValue = rawValue
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let text = try? container.decode(String.self) {
            rawValue = text
        } else {
            rawValue = try String(describing: container.decode(Decimal.self))
        }
    }

    public var description: String { rawValue }

    public static func < (lhs: BoardPosition, rhs: BoardPosition) -> Bool {
        (Decimal(string: lhs.rawValue) ?? 0) < (Decimal(string: rhs.rawValue) ?? 0)
    }
}

/// One employee's row on a day's board, with that employee's records.
public struct BoardRow: Decodable, Sendable, Hashable, Identifiable {
    /// The member of the row (`Pick<StoreMember, "id" | "displayName" | "role" | "isServiceProvider" | "status" | "employmentType">`).
    public struct Membership: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var displayName: String
        public var role: StoreRole
        public var isServiceProvider: Bool
        public var status: String
        public var employmentType: EmploymentType?

        public init(
            id: String,
            displayName: String,
            role: StoreRole,
            isServiceProvider: Bool,
            status: String,
            employmentType: EmploymentType? = nil,
        ) {
            self.id = id
            self.displayName = displayName
            self.role = role
            self.isServiceProvider = isServiceProvider
            self.status = status
            self.employmentType = employmentType
        }
    }

    public var id: String
    public var membershipId: String
    public var position: BoardPosition
    public var isHidden: Bool
    /// A cash settlement exists for the member on this day and no scheduled cash is still due.
    public var cashSettled: Bool?
    /// The day is closed and this employee still has cash due (apps/api/src/boards/board-values.ts `boardCashState`).
    public var cashUnsettled: Bool?
    public var version: Int
    public var membership: Membership
    public var shifts: [Shift]
    public var workRecords: [WorkRecord]
    public var statistics: BoardStatistics

    public init(
        id: String,
        membershipId: String,
        position: BoardPosition,
        isHidden: Bool,
        cashSettled: Bool? = nil,
        cashUnsettled: Bool? = nil,
        version: Int,
        membership: Membership,
        shifts: [Shift] = [],
        workRecords: [WorkRecord] = [],
        statistics: BoardStatistics,
    ) {
        self.id = id
        self.membershipId = membershipId
        self.position = position
        self.isHidden = isHidden
        self.cashSettled = cashSettled
        self.cashUnsettled = cashUnsettled
        self.version = version
        self.membership = membership
        self.shifts = shifts
        self.workRecords = workRecords
        self.statistics = statistics
    }
}

/// What a drawer payment was for.
public enum CashBalancePaymentKind: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case dailySettlement = "DAILY_SETTLEMENT"
    case payroll = "PAYROLL"
    case handoff = "HANDOFF"
    case unknown = "UNKNOWN"
}

/// Cash paid out of the drawer.
public struct CashBalancePayment: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var membershipId: String?
    public var kind: CashBalancePaymentKind
    @LenientBusinessDate public var date: BusinessDate
    @LenientOptionalBusinessDate public var paymentDate: BusinessDate?
    public var name: String?
    @LenientBusinessDate public var periodStart: BusinessDate
    @LenientBusinessDate public var periodEnd: BusinessDate
    public var amountCents: Cents

    public init(
        id: String,
        membershipId: String? = nil,
        kind: CashBalancePaymentKind,
        date: BusinessDate,
        paymentDate: BusinessDate? = nil,
        name: String? = nil,
        periodStart: BusinessDate,
        periodEnd: BusinessDate,
        amountCents: Cents,
    ) {
        self.id = id
        self.membershipId = membershipId
        self.kind = kind
        self.date = date
        self.paymentDate = paymentDate
        self.name = name
        self.periodStart = periodStart
        self.periodEnd = periodEnd
        self.amountCents = amountCents
    }
}

/// An amount paid on one date.
public struct CashBalancePaymentDate: Decodable, Sendable, Hashable {
    @LenientBusinessDate public var date: BusinessDate
    public var amountCents: Cents

    public init(date: BusinessDate, amountCents: Cents) {
        self.date = date
        self.amountCents = amountCents
    }
}

/// One employee's drawer cash for one work day.
public struct CashBalanceWorkDay: Decodable, Sendable, Hashable {
    public var membershipId: String
    public var name: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var expectedCents: Cents
    public var paidCents: Cents
    public var unpaidCents: Cents
    public var deductedCents: Cents
    public var handoffCents: Cents
    public var paymentDates: [CashBalancePaymentDate]?

    public init(
        membershipId: String,
        name: String,
        businessDate: BusinessDate,
        expectedCents: Cents,
        paidCents: Cents,
        unpaidCents: Cents,
        deductedCents: Cents,
        handoffCents: Cents,
        paymentDates: [CashBalancePaymentDate]? = nil,
    ) {
        self.membershipId = membershipId
        self.name = name
        self.businessDate = businessDate
        self.expectedCents = expectedCents
        self.paidCents = paidCents
        self.unpaidCents = unpaidCents
        self.deductedCents = deductedCents
        self.handoffCents = handoffCents
        self.paymentDates = paymentDates
    }
}

/// Drawer cash paid in this period for work before the reset date.
public struct CashBalancePriorPeriodPayout: Decodable, Sendable, Hashable {
    public var membershipId: String
    public var name: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var paidCents: Cents
    public var paymentDates: [CashBalancePaymentDate]

    public init(
        membershipId: String,
        name: String,
        businessDate: BusinessDate,
        paidCents: Cents,
        paymentDates: [CashBalancePaymentDate] = [],
    ) {
        self.membershipId = membershipId
        self.name = name
        self.businessDate = businessDate
        self.paidCents = paidCents
        self.paymentDates = paymentDates
    }
}

/// How the drawer balance was reached.
public struct CashBalanceBreakdown: Decodable, Sendable, Hashable {
    public var openingCents: Cents
    public var serviceReceiptsCents: Cents
    public var giftCardReceiptsCents: Cents
    public var retainedTipsCents: Cents
    public var payrollPaidCents: Cents
    public var handoffPaidCents: Cents
    public var payments: [CashBalancePayment]
    public var workDays: [CashBalanceWorkDay]?
    public var priorPeriodPayouts: [CashBalancePriorPeriodPayout]?

    public init(
        openingCents: Cents,
        serviceReceiptsCents: Cents,
        giftCardReceiptsCents: Cents,
        retainedTipsCents: Cents,
        payrollPaidCents: Cents,
        handoffPaidCents: Cents,
        payments: [CashBalancePayment] = [],
        workDays: [CashBalanceWorkDay]? = nil,
        priorPeriodPayouts: [CashBalancePriorPeriodPayout]? = nil,
    ) {
        self.openingCents = openingCents
        self.serviceReceiptsCents = serviceReceiptsCents
        self.giftCardReceiptsCents = giftCardReceiptsCents
        self.retainedTipsCents = retainedTipsCents
        self.payrollPaidCents = payrollPaidCents
        self.handoffPaidCents = handoffPaidCents
        self.payments = payments
        self.workDays = workDays
        self.priorPeriodPayouts = priorPeriodPayouts
    }
}

/// The cash drawer (钱匣) balance since the last reset; disabled stores send `enabled: false` and nils.
public struct CashBalance: Decodable, Sendable, Hashable {
    public var enabled: Bool
    @LenientOptionalBusinessDate public var resetDate: BusinessDate?
    public var balanceCents: Cents?
    public var missingClosingDates: [BusinessDate]
    public var breakdown: CashBalanceBreakdown?

    public init(
        enabled: Bool,
        resetDate: BusinessDate? = nil,
        balanceCents: Cents? = nil,
        missingClosingDates: [BusinessDate] = [],
        breakdown: CashBalanceBreakdown? = nil,
    ) {
        self.enabled = enabled
        self.resetDate = resetDate
        self.balanceCents = balanceCents
        self.missingClosingDates = missingClosingDates
        self.breakdown = breakdown
    }
}

/// The average revenue of recent closed days (board statistics and finance summary days).
public struct RecentClosedRevenue: Decodable, Sendable, Hashable {
    public var dayCount: Int
    public var averageCents: Cents

    public init(dayCount: Int, averageCents: Cents) {
        self.dayCount = dayCount
        self.averageCents = averageCents
    }
}

/// `GET /stores/:storeId/boards/:date`: one day's board. Employees receive every row on the current day;
/// the App shows only their own (design doc 5.1).
public struct BoardResponse: Decodable, Sendable, Hashable {
    /// The day totals: `BoardStatistics & { … }` in TypeScript. The shared fields live in `totals`
    /// (decoded from the same JSON object) and read through, e.g. `statistics.recordCount`.
    @dynamicMemberLookup
    public struct Statistics: Decodable, Sendable, Hashable {
        public var totals: BoardStatistics
        public var customerTypeCounts: CustomerTypeCounts?
        public var cashBalance: CashBalance?
        public var cashChangeCents: Cents?
        public var revenueCents: Cents
        public var totalIncomeCents: Cents
        public var recentClosedRevenue: RecentClosedRevenue?

        public init(
            totals: BoardStatistics,
            customerTypeCounts: CustomerTypeCounts? = nil,
            cashBalance: CashBalance? = nil,
            cashChangeCents: Cents? = nil,
            revenueCents: Cents,
            totalIncomeCents: Cents,
            recentClosedRevenue: RecentClosedRevenue? = nil,
        ) {
            self.totals = totals
            self.customerTypeCounts = customerTypeCounts
            self.cashBalance = cashBalance
            self.cashChangeCents = cashChangeCents
            self.revenueCents = revenueCents
            self.totalIncomeCents = totalIncomeCents
            self.recentClosedRevenue = recentClosedRevenue
        }

        public init(from decoder: any Decoder) throws {
            totals = try BoardStatistics(from: decoder)
            let container = try decoder.container(keyedBy: CodingKeys.self)
            customerTypeCounts = try container.decodeIfPresent(CustomerTypeCounts.self, forKey: .customerTypeCounts)
            cashBalance = try container.decodeIfPresent(CashBalance.self, forKey: .cashBalance)
            cashChangeCents = try container.decodeIfPresent(Cents.self, forKey: .cashChangeCents)
            revenueCents = try container.decode(Cents.self, forKey: .revenueCents)
            totalIncomeCents = try container.decode(Cents.self, forKey: .totalIncomeCents)
            recentClosedRevenue = try container.decodeIfPresent(RecentClosedRevenue.self, forKey: .recentClosedRevenue)
        }

        public subscript<Value>(dynamicMember keyPath: KeyPath<BoardStatistics, Value>) -> Value {
            totals[keyPath: keyPath]
        }

        private enum CodingKeys: String, CodingKey {
            case customerTypeCounts, cashBalance, cashChangeCents, revenueCents, totalIncomeCents, recentClosedRevenue
        }
    }

    /// The opening-order state of the day.
    public struct Ranking: Decodable, Sendable, Hashable {
        public var enabled: Bool
        public var rankedAt: Date?
        public var explanation: RankingExplanation?

        public init(enabled: Bool, rankedAt: Date? = nil, explanation: RankingExplanation? = nil) {
            self.enabled = enabled
            self.rankedAt = rankedAt
            self.explanation = explanation
        }
    }

    /// Nil until the day's board row exists on the server.
    public var id: String?
    public var storeId: String
    @LenientBusinessDate public var businessDate: BusinessDate
    public var version: Int
    public var isClosed: Bool
    public var rows: [BoardRow]
    public var giftCardSales: [GiftCardSale]
    /// The next free four-digit card number, or `""` when 9999 is used up.
    public var nextGiftCardSerialNumber: String
    public var statistics: Statistics
    public var ranking: Ranking

    public init(
        id: String? = nil,
        storeId: String,
        businessDate: BusinessDate,
        version: Int,
        isClosed: Bool,
        rows: [BoardRow] = [],
        giftCardSales: [GiftCardSale] = [],
        nextGiftCardSerialNumber: String,
        statistics: Statistics,
        ranking: Ranking,
    ) {
        self.id = id
        self.storeId = storeId
        self.businessDate = businessDate
        self.version = version
        self.isClosed = isClosed
        self.rows = rows
        self.giftCardSales = giftCardSales
        self.nextGiftCardSerialNumber = nextGiftCardSerialNumber
        self.statistics = statistics
        self.ranking = ranking
    }
}

/// `GET /stores/:storeId/business-days/current`: the store's current business day by the server clock.
public struct CurrentBusinessDay: Decodable, Sendable, Hashable {
    @LenientBusinessDate public var businessDate: BusinessDate
    public var timezone: String
    public var businessCutoffLocal: String
    public var serverTime: Date

    public init(businessDate: BusinessDate, timezone: String, businessCutoffLocal: String, serverTime: Date) {
        self.businessDate = businessDate
        self.timezone = timezone
        self.businessCutoffLocal = businessCutoffLocal
        self.serverTime = serverTime
    }
}

/// `GET /stores/:storeId/business-days/open-work-dates`: dates with records, and closed dates with their revenue.
/// Not in the contracts; the shape is `OpenWorkDatesResponse` in apps/web/lib/business-date-calendar-cache.ts.
public struct OpenWorkDatesResponse: Decodable, Sendable, Hashable {
    /// A closed day and its totals for the calendar cell.
    public struct ClosedDate: Decodable, Sendable, Hashable {
        public var date: BusinessDate
        public var discountedFeePerformanceCents: Cents
        public var revenueCents: Cents

        public init(date: BusinessDate, discountedFeePerformanceCents: Cents, revenueCents: Cents) {
            self.date = date
            self.discountedFeePerformanceCents = discountedFeePerformanceCents
            self.revenueCents = revenueCents
        }
    }

    public var dates: [BusinessDate]
    public var closedDates: [ClosedDate]

    public init(dates: [BusinessDate] = [], closedDates: [ClosedDate] = []) {
        self.dates = dates
        self.closedDates = closedDates
    }
}

/// `POST …/boards/:date/apply-weekly-dispatch`: `{ applied: false }`, or `{ applied: true, addedCount, ranked }`
/// (Worker: apps/cloudflare/src/weekly-dispatch-apply.mts, which always sends `applied`).
public struct ApplyWeeklyDispatchResponse: Decodable, Sendable, Hashable {
    public var applied: Bool
    public var addedCount: Int?
    public var ranked: Bool?

    public init(applied: Bool, addedCount: Int? = nil, ranked: Bool? = nil) {
        self.applied = applied
        self.addedCount = addedCount
        self.ranked = ranked
    }
}

/// `PATCH …/boards/:date/rows/:rowId`: the updated row and board versions, and whether the row was removed
/// instead of hidden (apps/cloudflare/src/board-row-write.mts; the web reads only `removed`).
public struct UpdateBoardRowResponse: Decodable, Sendable, Hashable {
    /// The row after the change (raw row fields; only the ones the App needs are modeled).
    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var membershipId: String
        public var isHidden: Bool
        public var version: Int

        public init(id: String, membershipId: String, isHidden: Bool, version: Int) {
            self.id = id
            self.membershipId = membershipId
            self.isHidden = isHidden
            self.version = version
        }
    }

    /// The board after the change.
    public struct Board: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var version: Int

        public init(id: String, version: Int) {
            self.id = id
            self.version = version
        }
    }

    public var row: Row
    public var board: Board
    public var removed: Bool

    public init(row: Row, board: Board, removed: Bool) {
        self.row = row
        self.board = board
        self.removed = removed
    }
}

// swiftlint:enable discouraged_optional_boolean
