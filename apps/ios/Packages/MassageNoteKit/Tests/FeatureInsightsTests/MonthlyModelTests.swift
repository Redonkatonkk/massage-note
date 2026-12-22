@testable import FeatureInsights
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

@MainActor
struct MonthlyModelTests {
    @Test func `reads the month and the two before it, all stopping at today's day`() async {
        let harness = InsightsHarness()
        let model = harness.monthly()
        await model.appear()

        #expect(await Set(harness.server.summaryRanges) == ["2026-12-01…2026-12-18", "2026-11-01…2026-11-18", "2026-10-01…2026-10-18"])
        let queries = await harness.server.summaryQueries
        #expect(queries.allSatisfy { $0.paymentMethod == .all && $0.amountType == .all && $0.highlightFilter == .all })
        #expect(queries.allSatisfy { $0.membershipIds.isEmpty })
        #expect(model.isPartial)
        #expect(model.current.value?.totals.totalTurnoverCents == 1_200_000)
        #expect(model.previous.value?.totals.totalTurnoverCents == 1_100_000)
        #expect(model.summaries[2].value?.totals.totalTurnoverCents == 1_000_000)
        #expect(model.loadedAt == SampleData.serverTime)
    }

    @Test func `a past month compares three complete months`() async {
        let harness = InsightsHarness()
        let model = harness.monthly()
        model.step(by: -1)
        await model.appear()

        #expect(model.month == BusinessDate(year: 2026, month: 11, day: 1))
        #expect(!model.isPartial)
        #expect(await Set(harness.server.summaryRanges) == ["2026-11-01…2026-11-30", "2026-10-01…2026-10-31", "2026-09-01…2026-09-30"])
    }

    @Test func `the stepper stops at the current month and returns to it`() {
        let model = InsightsHarness().monthly()
        #expect(!model.canGoForward)
        model.step(by: 1)
        #expect(model.month == BusinessDate(year: 2026, month: 12, day: 1))
        model.step(by: -14)
        #expect(model.month == BusinessDate(year: 2025, month: 10, day: 1))
        #expect(model.canGoForward)
        model.goToCurrentMonth()
        #expect(model.month == BusinessDate(year: 2026, month: 12, day: 1))
        model.step(by: -1000)
        #expect(model.month == MonthlyModel.earliestMonth)
        #expect(!model.canGoBack)
    }

    @Test func `every visit and every refresh reads all three months; a failure keeps the shown numbers`() async {
        let harness = InsightsHarness()
        let model = harness.monthly()
        await model.appear()
        await harness.server.failSummary(from: BusinessDate(year: 2026, month: 12, day: 1), with: .networkDown)
        await model.appear()
        #expect(await harness.server.summaryQueries.count == 6)
        #expect(model.current.error == .networkDown)
        #expect(model.current.value?.totals.totalTurnoverCents == 1_200_000)

        await model.refresh()
        #expect(await harness.server.summaryQueries.count == 9)
    }

    @Test func `a failed comparison month shows its reason and is retried alone`() async {
        let harness = InsightsHarness()
        let october = BusinessDate(year: 2026, month: 10, day: 1)
        await harness.server.failSummary(from: october, with: .serverDown)
        let model = harness.monthly()
        await model.appear()

        #expect(model.current.value != nil)
        #expect(model.comparison.failures.map(\.id) == [2])
        #expect(model.comparison.failures.first?.message.contains(AppError.serverDown.displayMessage) == true)
        #expect(model.comparison.rows.first?.values.last == "—")

        await harness.server.failSummary(from: october, with: nil)
        await model.retry(period: 2)
        #expect(await harness.server.summaryRanges.suffix(1) == ["2026-10-01…2026-10-18"])
        #expect(await harness.server.summaryQueries.count == 4)
        #expect(model.comparison.failures.isEmpty)
        #expect(model.comparison.rows.first?.values == ["$12,000.00", "$11,000.00", "$10,000.00"])
    }

    @Test func `the month's own failure is the page's error`() async {
        let harness = InsightsHarness()
        await harness.server.failSummary(from: BusinessDate(year: 2026, month: 12, day: 1), with: .networkDown)
        let model = harness.monthly()
        await model.appear()

        #expect(model.current.error == .networkDown)
        #expect(model.current.value == nil)
        #expect(model.previous.value != nil)
        #expect(model.comparison.failures.isEmpty, "the month itself is not a comparison failure")
    }

    @Test func `a new month shows no numbers of the old month while it loads or fails`() async {
        let harness = InsightsHarness()
        let model = harness.monthly()
        await model.appear()
        await harness.server.failSummary(from: BusinessDate(year: 2026, month: 11, day: 1), with: .networkDown)
        model.step(by: -1)
        await model.appear()

        #expect(model.current.value == nil)
        #expect(model.current.error == .networkDown)
    }

    @Test func `the headline numbers come from the month's summary with the change against last month`() async throws {
        let harness = InsightsHarness()
        let model = harness.monthly()
        await model.appear()
        let metrics = try model.metrics(for: #require(model.current.value))

        #expect(metrics.map(\.label) == [tr("月度总流水"), tr("店铺收入"), tr("扣手续费后总收入"), tr("服务单数")])
        #expect(metrics.map(\.value) == ["$12,000.00", "$4,856.00", "$4,601.30", "145"])
        #expect(metrics[0].change.text == "9.1%")
        #expect(metrics[0].change.trend == .up)
        #expect(metrics[1].change.trend == .unchanged)
        #expect(metrics.allSatisfy { $0.change.comparison == tr("较上月") })
    }

    @Test func `the change shows a percentage only when last month is above zero`() {
        let up = MonthlyPresentation.change(.money(12501), previous: .money(10000), isReadingPrevious: false)
        #expect(up.text == "25.0%")
        #expect(up.trend == .up)
        let down = MonthlyPresentation.change(.money(-500), previous: .money(1000), isReadingPrevious: false)
        #expect(down.text == "150.0%")
        #expect(down.trend == .down)
        #expect(MonthlyPresentation.change(.money(100), previous: .money(0), isReadingPrevious: false) == .new(comparison: tr("较上月")))
        let zero = MonthlyPresentation.change(.money(0), previous: .money(0), isReadingPrevious: false)
        #expect(zero.text == "$0.00")
        #expect(zero.trend == .unchanged)
        let fromNegative = MonthlyPresentation.change(.money(100), previous: .money(-100), isReadingPrevious: false)
        #expect(fromNegative.text == "$2.00")
        #expect(fromNegative.trend == .up)
        #expect(MonthlyPresentation.change(.count(3), previous: nil, isReadingPrevious: true).text == tr("正在读取对比…"))
        #expect(MonthlyPresentation.change(.count(3), previous: nil, isReadingPrevious: false).text == tr("暂无可用对比"))
    }

    @Test func `the table's change is signed`() {
        #expect(MonthlyPresentation.signedChange(.money(12501), previous: .money(10000)) == "+25.0%")
        #expect(MonthlyPresentation.signedChange(.money(-500), previous: .money(1000)) == "-150.0%")
        #expect(MonthlyPresentation.signedChange(.money(100), previous: .money(-100)) == "+$2.00")
        #expect(MonthlyPresentation.signedChange(.count(4), previous: .count(9)) == "-55.6%")
        #expect(MonthlyPresentation.signedChange(.count(4), previous: .count(0)) == tr("本期新增"))
        #expect(MonthlyPresentation.signedChange(.decimal(1.5), previous: nil) == "—")
    }

    @Test func `the comparison has three month columns and dashes for missing values`() async throws {
        let harness = InsightsHarness()
        let model = harness.monthly()
        await model.appear()
        let comparison = model.comparison

        #expect(comparison.columns.map(\.range) == ["12/1–12/18", "11/1–11/18", "10/1–10/18"])
        #expect(comparison.rows.count == 18)
        let average = try #require(comparison.rows.first { $0.id == "averageRevenue" })
        #expect(average.values == ["$700.00", "$700.00", "$700.00"])
        #expect(average.change == "0.0%")
        let visits = try #require(comparison.rows.first { $0.id == "dailyVisits" })
        #expect(visits.unit == tr("人次/天"))
    }

    @Test func `employee subtotals are the server's numbers with cents`() async throws {
        let harness = InsightsHarness()
        let model = harness.monthly()
        await model.appear()
        let employees = try MonthlyPresentation.employees(#require(model.current.value))
        let mei = try #require(employees.first { $0.name == "Mei Lin" })
        let summary = try #require(SampleData.monthSummary.employees.first { $0.displayName == "Mei Lin" })

        #expect(employees.map(\.name) == SampleData.monthSummary.employees.map(\.displayName))
        #expect(mei.records == tr("%d 单", summary.recordCount))
        #expect(mei.wage == Money.usdPrecise(summary.totalLargeFeeWageCents))
        #expect(mei.tips == Money.usdPrecise(summary.totalTipCents))
        #expect(mei.income == Money.usdPrecise(summary.employeeIncomeCents))
        #expect(mei.base.contains(Money.usdPrecise(summary.grossFeeBaseCents)))
    }

    @Test func `employees read nothing`() async {
        let harness = InsightsHarness(membership: InsightsHarness.employee)
        let model = harness.monthly()
        await model.appear()
        await model.refresh()
        await model.retry(period: 1)
        #expect(await harness.server.summaryQueries.isEmpty)
    }
}
