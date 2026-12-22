import Foundation
import MNCore
import MNModels
import MNStrings

/// The date range of the analysis page (web quick ranges plus the custom dates of `analytics-panel.tsx`).
nonisolated enum AnalysisRange: Hashable, Sendable {
    case last7
    case last30
    case thisMonth
    /// No dates: the server starts at the store's first data and ends today.
    case all
    case custom(from: BusinessDate, to: BusinessDate)

    /// The presets of the range menu, in menu order.
    static let presets: [AnalysisRange] = [.last7, .last30, .thisMonth, .all]

    /// The dates sent for this range on `today` (nil: let the server choose).
    func dates(today: BusinessDate) -> (from: BusinessDate?, to: BusinessDate?) {
        switch self {
        case .last7: (today.adding(days: -6), today)
        case .last30: (today.adding(days: -29), today)
        case .thisMonth: (today.startOfMonth, today)
        case .all: (nil, nil)
        case let .custom(from, to): (from, to)
        }
    }

    /// The menu button's text: `近 30 天`; a custom range shows its dates, with their years when `today`'s is another.
    func title(today: BusinessDate) -> String {
        switch self {
        case .last7: tr("近 7 天")
        case .last30: tr("近 30 天")
        case .thisMonth: tr("本月")
        case .all: tr("全部日期")
        case let .custom(from, to): InsightsFormat.dateRange(from, to, today: today)
        }
    }
}

nonisolated extension FinanceHighlightFilter {
    /// The highlight menu's text (web `analytics-panel.tsx`; `全部记工` from the mockup).
    var title: String {
        switch self {
        case .onlyHighlighted: tr("仅高光")
        case .excludeHighlighted: tr("排除高光")
        case .all, .unknown: tr("全部记工")
        }
    }

    /// The choices of the highlight menu.
    static let choices: [FinanceHighlightFilter] = [.all, .onlyHighlighted, .excludeHighlighted]
}

/// One of the four headline results (tech spec 9.10 table; mockup `insights.html`).
nonisolated struct TrendMetric: Identifiable, Equatable, Sendable {
    let id: String
    let label: String
    let value: String
    let unit: String?
    let change: ChangeDisplay
}

nonisolated enum TrendPresentation {
    /// The four results in mockup order. `trends == nil` shows `—` and `暂无数据` in each (tech spec 9.10).
    static func metrics(_ trends: FinanceAnalyticsTrends?) -> [TrendMetric] {
        [
            metric("revenue7", tr("7 天日均营业额"), trends?.revenue7, days: 7, isCount: false),
            metric("revenue30", tr("30 天日均营业额"), trends?.revenue30, days: 30, isCount: false),
            metric("records30", tr("30 天日均单量"), trends?.records30, days: 30, isCount: true),
            metric("income30", tr("30 天总收入"), trends?.income30, days: 30, isCount: false),
        ]
    }

    /// The change line under a result: `NEW` is `本期新增`, `COMPARABLE` is the arrow and the server's
    /// `changeTenthsPercent`, anything else is gray `无可比数据` (tech spec 9.10).
    static func change(_ comparison: FinanceTrendComparison, days: Int) -> ChangeDisplay {
        let against = tr("较前 %d 天", days)
        switch comparison.status {
        case .new:
            return .new(comparison: against)
        case .comparable:
            guard let tenths = comparison.changeTenthsPercent else { return .unavailable }
            return ChangeDisplay(
                text: InsightsFormat.tenthsPercent(tenths),
                trend: trend(comparison.direction, tenths),
                comparison: against,
            )
        case .noSamples, .noBaseline, .zeroBaseline, .negativeBaseline, .unknown:
            return .unavailable
        }
    }

    /// The value of a result: cents with cents for money; the server's one-decimal string for the record count.
    static func value(_ value: TrendValue?, isCount: Bool) -> String {
        guard let value else { return InsightsFormat.missing }
        if isCount { return value.rawValue }
        return value.cents.map(Money.usdPrecise) ?? InsightsFormat.missing
    }

    private static func metric(
        _ id: String,
        _ label: String,
        _ comparison: FinanceTrendComparison?,
        days: Int,
        isCount: Bool,
    ) -> TrendMetric {
        TrendMetric(
            id: id,
            label: label,
            value: value(comparison?.current.value, isCount: isCount),
            unit: isCount ? tr("笔") : nil,
            change: comparison.map { change($0, days: days) } ?? .noData,
        )
    }

    /// The server's direction; without one, the sign of the change.
    private static func trend(_ direction: FinanceTrendDirection?, _ tenths: Int) -> ChangeDisplay.Trend {
        switch direction {
        case .up: .up
        case .down: .down
        case .flat: .unchanged
        case .unknown, nil: tenths > 0 ? .up : tenths < 0 ? .down : .unchanged
        }
    }
}

/// One weekday row of `星期平均营业额` (design doc 5.6: Monday first, the highest in the data color).
nonisolated struct WeekdayBar: Identifiable, Equatable, Sendable {
    /// 0 = Monday.
    let weekday: Int
    let name: String
    let cents: Cents?
    let amount: String
    let isHighest: Bool

    var id: Int { weekday }
}

nonisolated enum WeekdayPresentation {
    /// The seven rows. The amount is the server's average for the records the highlight filter selects:
    /// `averageCents` for all records (tech spec 9.10), `highlightedAverageCents` / `nonHighlightedAverageCents`
    /// for the other two filters. A weekday without closed days shows `—` and no bar.
    static func bars(_ comparison: WeekdayRevenueComparison, filter: FinanceHighlightFilter) -> [WeekdayBar] {
        let rows = comparison.weekdays.sorted { $0.weekday < $1.weekday }
        let values = rows.map { average($0, filter: filter)?.cents }
        let highest = values.compactMap(\.self).max()
        return zip(rows, values).map { row, cents in
            WeekdayBar(
                weekday: row.weekday,
                name: DateDisplay.weekdayName(row.weekday, chinese: MNStrings.isChinese),
                cents: cents,
                amount: cents.map(Money.usdPrecise) ?? InsightsFormat.missing,
                isHighest: cents != nil && cents == highest && (highest ?? 0) > 0,
            )
        }
    }

    /// `已日结 30 天`: the closed days in the range (days with revenue).
    static func closedDayCount(_ comparison: WeekdayRevenueComparison) -> Int {
        comparison.days.count(where: { $0.revenueCents != nil })
    }

    /// The chart's spoken conclusion: the highest and lowest weekday.
    static func summary(_ bars: [WeekdayBar]) -> String {
        let known = bars.filter { $0.cents != nil }
        guard let high = known.max(by: { ($0.cents ?? 0) < ($1.cents ?? 0) }),
              let low = known.min(by: { ($0.cents ?? 0) < ($1.cents ?? 0) })
        else { return tr("暂无已日结数据") }
        return tr("最高：%@ %@；最低：%@ %@", high.name, high.amount, low.name, low.amount)
    }

    private static func average(_ row: WeekdayRevenueComparison.Weekday, filter: FinanceHighlightFilter) -> CentsString? {
        switch filter {
        case .onlyHighlighted: row.highlightedAverageCents
        case .excludeHighlighted: row.nonHighlightedAverageCents
        case .all, .unknown: row.averageCents
        }
    }
}
