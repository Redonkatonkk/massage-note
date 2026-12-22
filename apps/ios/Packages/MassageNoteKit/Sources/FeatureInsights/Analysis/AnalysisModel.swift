import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNStrings
import Observation

/// The 分析 page (tech spec 9.10, design doc 5.6): `analytics(dateFrom?, dateTo?, highlightFilter)` for the chosen
/// range and highlight filter, read on every visit, when the range or filter changes and on pull to refresh. No
/// realtime refresh (tech spec 8.4). Every number is the server's; this model only picks fields.
@MainActor
@Observable
final class AnalysisModel {
    let context: StoreContext
    private(set) var range: AnalysisRange = .last30
    private(set) var highlightFilter: FinanceHighlightFilter = .all
    private(set) var analytics: Loadable<FinanceAnalyticsResponse> = .idle
    private(set) var loadedAt: Date?
    /// The curves the chart draws; at least one (web: `请至少选择一条曲线`).
    private(set) var visibleCurves: Set<CurveKind> = [.average30]
    /// The month the revenue calendar shows; nil follows the response's last month (reset when the query changes).
    private(set) var calendarMonth: BusinessDate?
    /// The day the finger rests on in the curve chart (an index into `days`), for the readout.
    private(set) var selectedDayIndex: Int?
    var isCustomRangePresented = false
    /// The custom-range sheet's drafts.
    var customFrom: BusinessDate
    var customTo: BusinessDate

    @ObservationIgnored @Dependency(\.financeClient) private var financeClient
    @ObservationIgnored @Dependency(\.date) private var clock
    /// The query the shown response answers.
    @ObservationIgnored private var loadedQuery: FinanceAnalyticsQuery?
    /// Bumped by every read; an older read's answer is dropped.
    @ObservationIgnored private var generation = 0

    init(context: StoreContext) {
        self.context = context
        let today = context.currentDay.businessDate
        customFrom = today.adding(days: -29)
        customTo = today
    }

    /// Owners and managers only (AppFeature hides the tab; this guards it again).
    var canView: Bool { context.canManage }
    /// The store's current business day: the end of the relative ranges and the latest date a range may use.
    var today: BusinessDate { context.currentDay.businessDate }

    /// What the page reads: the range's dates on `today` and the highlight filter, which the web always sends.
    var query: FinanceAnalyticsQuery {
        let dates = range.dates(today: today)
        return FinanceAnalyticsQuery(dateFrom: dates.from, dateTo: dates.to, highlightFilter: highlightFilter)
    }

    /// `已日结至 12月17日`: the last closed day the trends use.
    var asOf: BusinessDate? { analytics.value?.trends?.asOf }

    // MARK: - Choices

    func select(_ newRange: AnalysisRange) {
        range = newRange
    }

    func select(_ filter: FinanceHighlightFilter) {
        highlightFilter = filter
    }

    /// Opens the custom dates with the current range (or the last 30 days for 全部日期).
    func beginCustomRange() {
        let dates = range.dates(today: today)
        customTo = dates.to ?? today
        customFrom = dates.from ?? analytics.value?.dateFrom ?? today.adding(days: -29)
        isCustomRangePresented = true
    }

    /// Start on or before the end, and the end no later than today (the server's rule).
    var isCustomRangeValid: Bool { customFrom <= customTo && customTo <= today }

    func applyCustomRange() {
        guard isCustomRangeValid else { return }
        range = .custom(from: customFrom, to: customTo)
        isCustomRangePresented = false
    }

    /// Shows or hides a curve; the last visible one stays.
    func setCurve(_ kind: CurveKind, visible: Bool) {
        if visible {
            visibleCurves.insert(kind)
        } else if visibleCurves.count > 1 {
            visibleCurves.remove(kind)
        }
    }

    /// The chart's touch: shows that day's readout; nil clears it.
    func selectDay(_ index: Int?) {
        selectedDayIndex = index
    }

    func stepCalendar(by months: Int, in response: FinanceAnalyticsResponse) {
        let shown = calendar(for: response).month
        calendarMonth = RevenueCalendarMonth.clamp(shown.adding(months: months), to: response)
    }

    // MARK: - Reads

    /// On every visit to the page and whenever `query` changes. The response of the same query stays until the answer.
    func appear() async {
        await refresh()
    }

    /// Pull to refresh and retry.
    func refresh() async {
        guard canView else { return }
        await read()
    }

    private func read() async {
        generation += 1
        let generation = generation
        let query = query
        analytics = loadedQuery == query ? analytics.reloading : .loading(previous: nil)
        do {
            let response = try await financeClient.analytics(context.storeID, query)
            guard generation == self.generation else { return }
            if loadedQuery != query {
                calendarMonth = nil
                selectedDayIndex = nil
            }
            analytics = .loaded(response)
            loadedQuery = query
            loadedAt = clock.now
        } catch {
            guard generation == self.generation else { return }
            analytics = analytics.failing(error)
        }
    }

    // MARK: - What the page shows (formatting of server fields)

    /// The dates the figures cover, as the server answered (web `analytics-panel.tsx`): the only place that tells
    /// where 全部日期 starts. Nil for custom dates, which the menu already shows.
    func rangeText(for response: FinanceAnalyticsResponse) -> String? {
        if case .custom = range { return nil }
        return InsightsFormat.dateRange(response.dateFrom, response.dateTo, today: today)
    }

    func metrics(for response: FinanceAnalyticsResponse) -> [TrendMetric] {
        TrendPresentation.metrics(response.trends)
    }

    func curve(for response: FinanceAnalyticsResponse) -> RevenueCurve {
        RevenueCurve(days: response.days, visible: visibleCurves)
    }

    /// `30 天滚动平均` while only the 30-day curve shows (mockup); the legend names the others.
    var curveMeta: String? {
        visibleCurves == [.average30] ? tr("30 天滚动平均") : nil
    }

    /// The weekday rows for the filter the shown response was read with.
    func weekdayBars(for response: FinanceAnalyticsResponse) -> [WeekdayBar] {
        WeekdayPresentation.bars(response.weekdayComparison, filter: loadedQuery?.highlightFilter ?? highlightFilter)
    }

    func calendar(for response: FinanceAnalyticsResponse) -> RevenueCalendarMonth {
        let month = RevenueCalendarMonth.clamp(calendarMonth ?? response.dateTo, to: response)
        return RevenueCalendarMonth(month: month, response: response)
    }

    /// The first-load skeleton's shape (drawn redacted).
    var placeholder: FinanceAnalyticsResponse { AnalysisPlaceholder.response(today: today) }
}

/// A response of the right shape for the first-load skeleton: four zero results, a flat curve, seven weekdays.
nonisolated enum AnalysisPlaceholder {
    static func response(today: BusinessDate) -> FinanceAnalyticsResponse {
        let from = today.adding(days: -29)
        let period = FinanceTrendPeriod(dateFrom: from, dateTo: today, closedDayCount: 0, value: "0")
        let comparison = FinanceTrendComparison(current: period, previous: period, changeTenthsPercent: 0, status: .comparable)
        return FinanceAnalyticsResponse(
            dateFrom: from,
            dateTo: today,
            hasData: true,
            trends: FinanceAnalyticsTrends(
                asOf: today,
                revenue7: comparison,
                revenue30: comparison,
                records30: FinanceTrendComparison(
                    current: FinanceTrendPeriod(dateFrom: from, dateTo: today, closedDayCount: 0, value: "0.0"),
                    previous: period,
                    changeTenthsPercent: 0,
                    status: .comparable,
                ),
                income30: comparison,
            ),
            weekdayComparison: WeekdayRevenueComparison(
                hasData: true,
                weekdays: (0 ..< 7).map { WeekdayRevenueComparison.Weekday(weekday: $0, closedDayCount: 0, averageCents: 100_000) },
            ),
            days: (0 ..< 30).map {
                FinanceAnalyticsResponse.Day(businessDate: from.adding(days: $0), count: 0, average30Cents: 100_000)
            },
        )
    }
}
