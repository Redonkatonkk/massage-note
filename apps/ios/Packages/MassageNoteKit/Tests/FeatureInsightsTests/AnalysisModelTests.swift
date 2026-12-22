@testable import FeatureInsights
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

@MainActor
struct AnalysisModelTests {
    private func day(_ offset: Int) -> BusinessDate { InsightsHarness.today.adding(days: offset) }

    @Test func `reads the last 30 days of all records by default`() async {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()

        #expect(await harness.server.analyticsQueries == [FinanceAnalyticsQuery(dateFrom: day(-29), dateTo: day(0), highlightFilter: .all)])
        #expect(model.analytics.value?.trends == SampleData.analytics.trends)
        #expect(model.asOf == BusinessDate(year: 2026, month: 12, day: 17))
        #expect(model.loadedAt == SampleData.serverTime)
    }

    @Test func `each range sends its own dates and all dates sends none`() async {
        let harness = InsightsHarness()
        let model = harness.analysis()
        let cases: [(AnalysisRange, BusinessDate?, BusinessDate?)] = [
            (.last7, day(-6), day(0)),
            (.thisMonth, BusinessDate(year: 2026, month: 12, day: 1), day(0)),
            (.all, nil, nil),
            (.custom(from: day(-40), to: day(-10)), day(-40), day(-10)),
        ]
        for (range, _, _) in cases {
            model.select(range)
            await model.appear()
        }
        let queries = await harness.server.analyticsQueries
        #expect(queries.map(\.dateFrom) == cases.map(\.1))
        #expect(queries.map(\.dateTo) == cases.map(\.2))
        #expect(queries.allSatisfy { $0.highlightFilter == .all })
    }

    @Test func `the highlight filter is sent and picks the matching weekday averages`() async throws {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()
        let response = try #require(model.analytics.value)
        let all = model.weekdayBars(for: response)
        #expect(all.map(\.cents) == SampleData.weekdayAverages)
        #expect(all.filter(\.isHighest).map(\.weekday) == [5])

        model.select(.onlyHighlighted)
        await model.appear()
        #expect(await harness.server.analyticsQueries.last?.highlightFilter == .onlyHighlighted)
        let highlighted = try model.weekdayBars(for: #require(model.analytics.value))
        #expect(highlighted.map(\.cents) == Array(repeating: 11000, count: 7))

        model.select(.excludeHighlighted)
        await model.appear()
        let plain = try model.weekdayBars(for: #require(model.analytics.value))
        #expect(plain.map(\.cents) == SampleData.weekdayAverages.map { $0 - 11000 })
    }

    @Test func `every visit reads the same query again and keeps the shown response meanwhile`() async throws {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()

        var closed = SampleData.analytics
        closed.trends?.asOf = day(0)
        await harness.server.set(analytics: closed)
        await harness.server.holdNextAnalytics()
        let visit = Task { await model.appear() }
        try #require(await harness.eventually { await harness.server.heldAnalyticsCount == 1 })
        #expect(model.analytics.isLoading)
        #expect(model.asOf == day(-1), "the numbers of the last visit stay until the answer")

        await harness.server.releaseAnalytics()
        await visit.value
        #expect(model.asOf == day(0))
        await model.refresh()
        #expect(await harness.server.analyticsQueries == Array(repeating: model.query, count: 3))
    }

    @Test func `a failed refresh keeps the shown response with the error`() async {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()
        await harness.server.failAnalytics(with: .serverDown)
        await model.refresh()

        #expect(model.analytics.error == .serverDown)
        #expect(model.analytics.value != nil)
        await model.appear()
        #expect(await harness.server.analyticsQueries.count == 3, "a failure is read again when the page shows")
    }

    @Test func `a failed read for a new range shows no numbers of the old range`() async {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()
        await harness.server.failAnalytics(with: .networkDown)
        model.select(.last7)
        await model.appear()

        #expect(model.analytics.error == .networkDown)
        #expect(model.analytics.value == nil)
    }

    @Test func `an older answer that arrives late is dropped`() async {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await harness.server.holdNextAnalytics()
        let slow = Task { await model.appear() }
        #expect(await harness.eventually { await harness.server.heldAnalyticsCount == 1 })

        model.select(.last7)
        await model.appear()
        await harness.server.releaseAnalytics()
        await slow.value

        #expect(model.analytics.value?.dateFrom == day(-6))
        #expect(model.query.dateFrom == day(-6))
    }

    @Test func `employees read nothing`() async {
        let harness = InsightsHarness(membership: InsightsHarness.employee)
        let model = harness.analysis()
        await model.appear()
        await model.refresh()

        #expect(!model.canView)
        #expect(await harness.server.analyticsQueries.isEmpty)
        #expect(model.analytics.value == nil)
    }

    @Test func `managers read like owners`() async {
        let harness = InsightsHarness(membership: InsightsHarness.manager)
        let model = harness.analysis()
        await model.appear()
        #expect(model.canView)
        #expect(await harness.server.analyticsQueries.count == 1)
    }

    @Test func `the four results are the server's values with their comparisons`() async throws {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()
        let metrics = try model.metrics(for: #require(model.analytics.value))

        #expect(metrics.map(\.value) == ["$1,098.20", "$1,054.24", "12.4", "$9,870.25"])
        #expect(metrics.map(\.unit) == [nil, nil, tr("笔"), nil])
        #expect(metrics.map(\.change.text) == ["3.4%", "1.8%", "4.2%", "2.6%"])
        #expect(metrics.map(\.change.trend) == [.up, .down, .up, .up])
        #expect(metrics.map(\.change.comparison) == [tr("较前 %d 天", 7), tr("较前 %d 天", 30), tr("较前 %d 天", 30), tr("较前 %d 天", 30)])
    }

    @Test func `without trends every result shows a dash and no data`() async throws {
        let harness = InsightsHarness()
        var response = SampleData.analytics
        response.trends = nil
        await harness.server.set(analytics: response)
        let model = harness.analysis()
        await model.appear()

        let metrics = try model.metrics(for: #require(model.analytics.value))
        #expect(metrics.map(\.value) == Array(repeating: "—", count: 4))
        #expect(metrics.allSatisfy { $0.change == .noData })
        #expect(model.asOf == nil)
    }

    /// 全部日期 sends no dates, so only the answer knows where the figures start.
    @Test func `the dates the figures cover come from the answer; custom dates are already in the menu`() async throws {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()
        #expect(try model.rangeText(for: #require(model.analytics.value)) == InsightsFormat.dateRange(day(-29), day(0)))

        var everything = SampleData.analytics
        everything.dateFrom = BusinessDate(year: 2025, month: 3, day: 4)
        everything.dateTo = day(0)
        await harness.server.set(analytics: everything)
        model.select(AnalysisRange.all)
        await model.appear()
        let text = try model.rangeText(for: #require(model.analytics.value))
        #expect(text == "\(InsightsFormat.fullDate(everything.dateFrom)) – \(InsightsFormat.fullDate(day(0)))")

        model.select(.custom(from: day(-40), to: day(-10)))
        await model.appear()
        #expect(try model.rangeText(for: #require(model.analytics.value)) == nil)
    }

    @Test func `the custom range opens on the current dates and refuses a start after the end or an end after today`() {
        let harness = InsightsHarness()
        let model = harness.analysis()
        model.select(.last7)
        model.beginCustomRange()
        #expect(model.isCustomRangePresented)
        #expect(model.customFrom == day(-6))
        #expect(model.customTo == day(0))

        model.customTo = day(1)
        #expect(!model.isCustomRangeValid)
        model.applyCustomRange()
        #expect(model.range == .last7)

        model.customTo = day(-10)
        model.customFrom = day(-9)
        #expect(!model.isCustomRangeValid)

        model.customFrom = day(-20)
        model.applyCustomRange()
        #expect(model.range == .custom(from: day(-20), to: day(-10)))
        #expect(!model.isCustomRangePresented)
    }

    @Test func `at least one curve stays visible`() {
        let model = InsightsHarness().analysis()
        #expect(model.visibleCurves == [.average30])
        #expect(model.curveMeta == tr("30 天滚动平均"))
        model.setCurve(.average30, visible: false)
        #expect(model.visibleCurves == [.average30])
        model.setCurve(.cumulative, visible: true)
        model.setCurve(.average30, visible: false)
        #expect(model.visibleCurves == [.cumulative])
        #expect(model.curveMeta == nil)
    }

    @Test func `the calendar starts at the last month, steps within the range and resets only for a new query`() async throws {
        let harness = InsightsHarness()
        let model = harness.analysis()
        await model.appear()
        var response = try #require(model.analytics.value)
        #expect(model.calendar(for: response).month == BusinessDate(year: 2026, month: 12, day: 1))

        model.stepCalendar(by: -1, in: response)
        #expect(model.calendar(for: response).month == BusinessDate(year: 2026, month: 11, day: 1))
        model.stepCalendar(by: -1, in: response)
        #expect(model.calendar(for: response).month == BusinessDate(year: 2026, month: 11, day: 1), "the range starts in November")

        await model.refresh()
        response = try #require(model.analytics.value)
        #expect(model.calendar(for: response).month == BusinessDate(year: 2026, month: 11, day: 1), "a refresh keeps the month")

        model.select(.last7)
        await model.appear()
        response = try #require(model.analytics.value)
        #expect(model.calendar(for: response).month == BusinessDate(year: 2026, month: 12, day: 1))
    }
}
