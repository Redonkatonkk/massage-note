@testable import FeatureInsights
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// Formatting of the analysis page: server changes, trend statuses, the curve's axes and gaps, weekday bars and the
/// revenue calendar. No business number is computed here.
struct AnalysisPresentationTests {
    private func comparison(_ status: FinanceTrendStatus, change: Int? = nil, direction: FinanceTrendDirection? = nil)
        -> FinanceTrendComparison {
        let date = BusinessDate(year: 2026, month: 12, day: 17)
        let period = FinanceTrendPeriod(dateFrom: date, dateTo: date, closedDayCount: 1, value: "100")
        return FinanceTrendComparison(current: period, previous: period, changeTenthsPercent: change, direction: direction, status: status)
    }

    @Test func `a change in tenths of a percent is written with one decimal and no sign`() {
        #expect(InsightsFormat.tenthsPercent(34) == "3.4%")
        #expect(InsightsFormat.tenthsPercent(-18) == "1.8%")
        #expect(InsightsFormat.tenthsPercent(125) == "12.5%")
        #expect(InsightsFormat.tenthsPercent(1255) == "125.5%")
        #expect(InsightsFormat.tenthsPercent(5) == "0.5%")
        #expect(InsightsFormat.tenthsPercent(0) == "0.0%")
    }

    @Test func `NEW is new, COMPARABLE is the arrow and the percentage, anything else has no comparable data`() {
        #expect(TrendPresentation.change(comparison(.new), days: 7) == .new(comparison: tr("较前 %d 天", 7)))
        let up = TrendPresentation.change(comparison(.comparable, change: 34, direction: .up), days: 7)
        #expect(up.text == "3.4%")
        #expect(up.trend == .up)
        let flat = TrendPresentation.change(comparison(.comparable, change: 0, direction: .flat), days: 30)
        #expect(flat.trend == .unchanged)
        let signOnly = TrendPresentation.change(comparison(.comparable, change: -7), days: 30)
        #expect(signOnly.trend == .down)
        #expect(TrendPresentation.change(comparison(.comparable), days: 30) == .unavailable)
        for status in [FinanceTrendStatus.noSamples, .noBaseline, .zeroBaseline, .negativeBaseline, .unknown] {
            #expect(TrendPresentation.change(comparison(status, change: 10), days: 30) == .unavailable)
        }
    }

    @Test func `a range shows its years unless it lies within the current one`() {
        let today = SampleData.businessDate
        let start = BusinessDate(year: 2025, month: 12, day: 1)
        let title = AnalysisRange.custom(from: start, to: today).title(today: today)
        #expect(title.contains("2025"))
        #expect(title.contains("2026"))
        let lastYear = AnalysisRange.custom(from: start, to: start.adding(days: 4)).title(today: today)
        #expect(lastYear == "\(InsightsFormat.fullDate(start)) – \(InsightsFormat.fullDate(start.adding(days: 4)))")
        #expect(AnalysisRange.custom(from: start, to: start).title(today: today) == InsightsFormat.fullDate(start))

        let thisYear = AnalysisRange.custom(from: today.startOfMonth, to: today).title(today: today)
        #expect(thisYear == InsightsFormat.dateRange(today.startOfMonth, today))
        #expect(!thisYear.contains("2026"))
    }

    @Test func `a missing current value is a dash`() {
        #expect(TrendPresentation.value(nil, isCount: false) == "—")
        #expect(TrendPresentation.value("12.4", isCount: true) == "12.4")
        #expect(TrendPresentation.value("-30", isCount: false) == "-$0.30")
    }

    @Test func `the y axis starts at round ticks below the lowest value`() {
        let curve = RevenueCurve(days: SampleData.analytics.days, visible: [.average30])
        #expect(curve.yTicks == [100_000, 105_000, 110_000, 115_000])
        #expect(curve.yDomain == 100_000 ... 115_000)
        #expect(curve.tickLabel(105_000) == "$1,050")
        #expect(RevenueCurve.ticks([]) == [])
        let flat = RevenueCurve.ticks([5000, 5000])
        #expect((flat.first ?? 0) < 5000 && (flat.last ?? 0) > 5000)
    }

    @Test func `x labels every week of a month and every day of a week`() {
        #expect(RevenueCurve.xTicks(count: 30) == [0, 7, 14, 21, 28])
        #expect(RevenueCurve.xTicks(count: 7) == Array(0 ..< 7))
        #expect(RevenueCurve.xTicks(count: 14) == [0, 3, 6, 9, 12])
        #expect(RevenueCurve.xTicks(count: 85) == [0, 21, 42, 63, 84])
        #expect(RevenueCurve.xTicks(count: 0) == [])
        let curve = RevenueCurve(days: SampleData.analytics.days, visible: [.average30])
        #expect(curve.axisLabel(0) == "11/18")
        #expect(curve.axisLabel(99) == "")
    }

    @Test func `the primary curve is labelled at its last value and the spoken summary states the trend`() {
        let curve = RevenueCurve(days: SampleData.analytics.days, visible: [.cumulative, .average30])
        #expect(curve.primary == .average30)
        #expect(curve.endPoint?.cents == 105_424)
        #expect(curve.endPoint?.index == 29)
        #expect(curve.points.count == 60)
        #expect(curve.accessibilitySummary.contains("$1,110.44"))
        #expect(curve.accessibilitySummary.contains("$1,054.24"))
        #expect(curve.readout(at: 29)?.contains("$1,003.25") == true)
        #expect(curve.readout(at: 30) == nil)
    }

    @Test func `days without a value break the line and a lone value is a dot`() {
        var days = Array(SampleData.analytics.days.prefix(6))
        days[2].average30Cents = nil
        days[4].average30Cents = nil
        let curve = RevenueCurve(days: days, visible: [.average30])
        #expect(curve.points.map(\.segment) == [0, 0, 1, 2])
        #expect(curve.points.map(\.isIsolated) == [false, false, true, true])
        #expect(curve.endPoint?.index == 5)

        let empty = RevenueCurve(days: days.map { var day = $0; day.average30Cents = nil; return day }, visible: [.average30])
        #expect(!empty.hasValues)
        #expect(empty.endPoint == nil)
        #expect(empty.accessibilitySummary == tr("暂无已日结数据"))
    }

    @Test func `weekday bars run Monday to Sunday and mark the highest`() {
        var comparison = SampleData.analytics.weekdayComparison
        comparison.weekdays.reverse()
        comparison.weekdays[0].averageCents = nil
        let bars = WeekdayPresentation.bars(comparison, filter: .all)
        #expect(bars.map(\.weekday) == Array(0 ..< 7))
        #expect(bars.map(\.name) == (0 ..< 7).map { DateDisplay.weekdayName($0, chinese: MNStrings.isChinese) })
        #expect(bars[6].amount == "—")
        #expect(!bars[6].isHighest)
        #expect(bars.filter(\.isHighest).map(\.amount) == ["$1,402.35"])
        #expect(WeekdayPresentation.closedDayCount(SampleData.analytics.weekdayComparison) == 30)
        #expect(WeekdayPresentation.summary(bars).contains("$1,402.35"))
    }

    @Test func `weekdays without any average have no highest bar`() {
        let comparison = WeekdayRevenueComparison(hasData: false, weekdays: (0 ..< 7).map { .init(weekday: $0, closedDayCount: 0) })
        let bars = WeekdayPresentation.bars(comparison, filter: .all)
        #expect(bars.allSatisfy { !$0.isHighest && $0.amount == "—" })
        #expect(WeekdayPresentation.summary(bars) == tr("暂无已日结数据"))
    }

    @Test func `the calendar shows a dash for an open day and zero for a closed day without revenue`() {
        var response = SampleData.analytics
        response.days[12].revenueCents = nil
        response.days[13].revenueCents = CentsString(0)
        let december = RevenueCalendarMonth(month: BusinessDate(year: 2026, month: 12, day: 9), response: response)

        #expect(december.month == BusinessDate(year: 2026, month: 12, day: 1))
        #expect(december.leadingBlanks == 1, "December 1, 2026 is a Tuesday")
        #expect(december.days.count == 31)
        #expect(december.days[0].amount == "0", "December 1 closed without revenue")
        #expect(december.days[16].amount == "1003")
        #expect(december.days[17].amount == nil, "December 18 is after the range")
        #expect(!december.canGoForward)
        #expect(december.canGoBack)

        let november = RevenueCalendarMonth(month: BusinessDate(year: 2026, month: 11, day: 1), response: response)
        #expect(november.days[16].amount == nil, "November 17 is before the range")
        #expect(november.days[17].amount == "871")
        #expect(november.days[30 - 1].amount == "—", "November 30 is open")
        #expect(november.days[30 - 1].accessibilityLabel.contains(tr("未日结")))
        #expect(!november.canGoBack)
        #expect(RevenueCalendarMonth.clamp(BusinessDate(year: 2027, month: 3, day: 1), to: response) == BusinessDate(
            year: 2026,
            month: 12,
            day: 1,
        ))
    }
}
