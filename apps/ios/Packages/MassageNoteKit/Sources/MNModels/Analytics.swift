import Foundation
import MNCore

// Ported from packages/contracts/src/finance-analytics.ts:12-53. This endpoint alone sends money as strings
// (`"123456"` or null), so its amounts are `CentsString` (tech spec 6.2). Use `CentsString` nowhere else.

/// An analytics amount: integer cents sent as a JSON string. `string | null` fields are `CentsString?`.
public struct CentsString: Decodable, Sendable, Hashable, ExpressibleByIntegerLiteral {
    public var cents: Cents

    public init(_ cents: Cents) {
        self.cents = cents
    }

    public init(integerLiteral value: Cents) {
        cents = value
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self)
        guard let value = Cents(raw) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid cents string: \(raw)")
        }
        cents = value
    }
}

/// A trend value as sent: integer cents (`"109820"`) for money metrics, a one-decimal count (`"12.4"`, `"-0.3"`)
/// for `records30` (Worker `displayValue` in apps/cloudflare/src/finance-query-analytics-values.mts).
public struct TrendValue: Decodable, Sendable, Hashable, ExpressibleByStringLiteral {
    public var rawValue: String

    public init(_ rawValue: String) {
        self.rawValue = rawValue
    }

    public init(stringLiteral value: String) {
        rawValue = value
    }

    public init(from decoder: any Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(String.self)
    }

    /// The value as cents for money metrics; nil for a decimal count.
    public var cents: Cents? { Cents(rawValue) }
}

/// Which way a trend moved against the previous period.
public enum FinanceTrendDirection: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case up = "UP"
    case down = "DOWN"
    case flat = "FLAT"
    case unknown = "UNKNOWN"
}

/// Whether a trend comparison is meaningful, and if not, why.
public enum FinanceTrendStatus: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case comparable = "COMPARABLE"
    case noSamples = "NO_SAMPLES"
    case noBaseline = "NO_BASELINE"
    case new = "NEW"
    case zeroBaseline = "ZERO_BASELINE"
    case negativeBaseline = "NEGATIVE_BASELINE"
    case unknown = "UNKNOWN"
}

/// Highlighted against other revenue, per closed day and per weekday.
public struct WeekdayRevenueComparison: Decodable, Sendable, Hashable {
    /// One closed day's revenue split.
    public struct Day: Decodable, Sendable, Hashable {
        @LenientBusinessDate public var businessDate: BusinessDate
        public var highlightedRevenueCents: CentsString?
        public var nonHighlightedRevenueCents: CentsString?
        public var revenueCents: CentsString?

        public init(
            businessDate: BusinessDate,
            highlightedRevenueCents: CentsString? = nil,
            nonHighlightedRevenueCents: CentsString? = nil,
            revenueCents: CentsString? = nil,
        ) {
            self.businessDate = businessDate
            self.highlightedRevenueCents = highlightedRevenueCents
            self.nonHighlightedRevenueCents = nonHighlightedRevenueCents
            self.revenueCents = revenueCents
        }
    }

    /// One weekday's averages; `weekday` 0 = Monday.
    public struct Weekday: Decodable, Sendable, Hashable {
        public var weekday: Int
        public var closedDayCount: Int
        public var highlightedAverageCents: CentsString?
        public var nonHighlightedAverageCents: CentsString?
        public var averageCents: CentsString?

        public init(
            weekday: Int,
            closedDayCount: Int,
            highlightedAverageCents: CentsString? = nil,
            nonHighlightedAverageCents: CentsString? = nil,
            averageCents: CentsString? = nil,
        ) {
            self.weekday = weekday
            self.closedDayCount = closedDayCount
            self.highlightedAverageCents = highlightedAverageCents
            self.nonHighlightedAverageCents = nonHighlightedAverageCents
            self.averageCents = averageCents
        }
    }

    public var hasData: Bool
    public var days: [Day]
    public var weekdays: [Weekday]

    public init(hasData: Bool, days: [Day] = [], weekdays: [Weekday] = []) {
        self.hasData = hasData
        self.days = days
        self.weekdays = weekdays
    }
}

/// One side of a trend comparison.
public struct FinanceTrendPeriod: Decodable, Sendable, Hashable {
    @LenientBusinessDate public var dateFrom: BusinessDate
    @LenientBusinessDate public var dateTo: BusinessDate
    public var closedDayCount: Int
    public var value: TrendValue?

    public init(dateFrom: BusinessDate, dateTo: BusinessDate, closedDayCount: Int, value: TrendValue? = nil) {
        self.dateFrom = dateFrom
        self.dateTo = dateTo
        self.closedDayCount = closedDayCount
        self.value = value
    }
}

/// A metric now against the period before.
public struct FinanceTrendComparison: Decodable, Sendable, Hashable {
    public var current: FinanceTrendPeriod
    public var previous: FinanceTrendPeriod
    /// Percentage in tenths: 125 means +12.5%.
    public var changeTenthsPercent: Int?
    public var difference: TrendValue?
    public var direction: FinanceTrendDirection?
    public var status: FinanceTrendStatus

    public init(
        current: FinanceTrendPeriod,
        previous: FinanceTrendPeriod,
        changeTenthsPercent: Int? = nil,
        difference: TrendValue? = nil,
        direction: FinanceTrendDirection? = nil,
        status: FinanceTrendStatus,
    ) {
        self.current = current
        self.previous = previous
        self.changeTenthsPercent = changeTenthsPercent
        self.difference = difference
        self.direction = direction
        self.status = status
    }
}

/// The four headline results of the insights page, as of the last closed day.
public struct FinanceAnalyticsTrends: Decodable, Sendable, Hashable {
    @LenientBusinessDate public var asOf: BusinessDate
    public var revenue7: FinanceTrendComparison
    public var revenue30: FinanceTrendComparison
    public var records30: FinanceTrendComparison
    public var income30: FinanceTrendComparison

    public init(
        asOf: BusinessDate,
        revenue7: FinanceTrendComparison,
        revenue30: FinanceTrendComparison,
        records30: FinanceTrendComparison,
        income30: FinanceTrendComparison,
    ) {
        self.asOf = asOf
        self.revenue7 = revenue7
        self.revenue30 = revenue30
        self.records30 = records30
        self.income30 = income30
    }
}

/// `GET /stores/:storeId/finance/analytics`: trends, the average revenue curve, weekdays and hours.
public struct FinanceAnalyticsResponse: Decodable, Sendable, Hashable {
    /// Records started in one hour of the day (0–23), over the range.
    public struct Hour: Decodable, Sendable, Hashable {
        public var hour: Int
        public var count: Int

        public init(hour: Int, count: Int) {
            self.hour = hour
            self.count = count
        }
    }

    /// One day of the range with its running averages (the curve's points).
    public struct Day: Decodable, Sendable, Hashable {
        @LenientBusinessDate public var businessDate: BusinessDate
        /// Records per hour, 24 entries.
        public var hours: [Int]
        public var count: Int
        public var lostCustomerCount: Int
        public var revenueCents: CentsString?
        public var averageCents: CentsString?
        public var averageDayCount: Int
        public var average30Cents: CentsString?
        public var average30DayCount: Int
        public var cumulativeAverageCents: CentsString?
        public var cumulativeAverageDayCount: Int

        public init(
            businessDate: BusinessDate,
            hours: [Int] = [],
            count: Int,
            lostCustomerCount: Int = 0,
            revenueCents: CentsString? = nil,
            averageCents: CentsString? = nil,
            averageDayCount: Int = 0,
            average30Cents: CentsString? = nil,
            average30DayCount: Int = 0,
            cumulativeAverageCents: CentsString? = nil,
            cumulativeAverageDayCount: Int = 0,
        ) {
            self.businessDate = businessDate
            self.hours = hours
            self.count = count
            self.lostCustomerCount = lostCustomerCount
            self.revenueCents = revenueCents
            self.averageCents = averageCents
            self.averageDayCount = averageDayCount
            self.average30Cents = average30Cents
            self.average30DayCount = average30DayCount
            self.cumulativeAverageCents = cumulativeAverageCents
            self.cumulativeAverageDayCount = cumulativeAverageDayCount
        }
    }

    /// One weekday's average revenue and hours; `weekday` 0 = Monday.
    public struct Weekday: Decodable, Sendable, Hashable {
        public var weekday: Int
        public var closedDayCount: Int
        public var calendarDayCount: Int
        public var averageCents: CentsString?
        public var hours: [Int]

        public init(weekday: Int, closedDayCount: Int, calendarDayCount: Int, averageCents: CentsString? = nil, hours: [Int] = []) {
            self.weekday = weekday
            self.closedDayCount = closedDayCount
            self.calendarDayCount = calendarDayCount
            self.averageCents = averageCents
            self.hours = hours
        }
    }

    @LenientBusinessDate public var dateFrom: BusinessDate
    @LenientBusinessDate public var dateTo: BusinessDate
    public var hasData: Bool
    public var trends: FinanceAnalyticsTrends?
    public var weekdayComparison: WeekdayRevenueComparison
    public var hours: [Hour]
    public var days: [Day]
    public var weekdays: [Weekday]

    public init(
        dateFrom: BusinessDate,
        dateTo: BusinessDate,
        hasData: Bool,
        trends: FinanceAnalyticsTrends? = nil,
        weekdayComparison: WeekdayRevenueComparison,
        hours: [Hour] = [],
        days: [Day] = [],
        weekdays: [Weekday] = [],
    ) {
        self.dateFrom = dateFrom
        self.dateTo = dateTo
        self.hasData = hasData
        self.trends = trends
        self.weekdayComparison = weekdayComparison
        self.hours = hours
        self.days = days
        self.weekdays = weekdays
    }
}
