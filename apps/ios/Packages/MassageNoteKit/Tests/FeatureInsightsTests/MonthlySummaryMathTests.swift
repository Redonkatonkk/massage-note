@testable import FeatureInsights
import MNCore
import Testing

/// Ported from `apps/web/app/finance/monthly-summary.test.ts` (tech spec 4.6). `monthlyRanges` is covered through
/// the comparison periods (its `previousFrom` / `previousTo` are the second period); `monthlyAverageDays` is not
/// ported because the App has no monthly average chart.
struct MonthlySummaryMathTests {
    private func date(_ raw: String) -> BusinessDate {
        BusinessDate(rawValue: raw) ?? BusinessDate(year: 1970, month: 1, day: 1)
    }

    private func periods(_ month: String, _ today: String) -> [MonthlySummaryMath.Period] {
        MonthlySummaryMath.comparisonPeriods(month: date(month), today: date(today))
    }

    @Test func `compares a current partial month with the same dates in the previous month`() {
        let october = periods("2026-10-01", "2026-10-22")
        #expect(october[0].dateFrom == date("2026-10-01"))
        #expect(october[0].dateTo == date("2026-10-22"))
        #expect(october[1].dateFrom == date("2026-09-01"))
        #expect(october[1].dateTo == date("2026-09-22"))
        #expect(periods("2026-03-01", "2026-03-31")[1].dateTo == date("2026-02-28"))
        #expect(periods("2024-03-01", "2024-03-31")[1].dateTo == date("2024-02-29"))
    }

    @Test func `compares completed calendar months including leap years and year boundaries`() {
        let february = periods("2024-02-01", "2026-10-22")
        #expect(february[0].dateFrom == date("2024-02-01"))
        #expect(february[0].dateTo == date("2024-02-29"))
        #expect(february[1].dateFrom == date("2024-01-01"))
        #expect(february[1].dateTo == date("2024-01-31"))
        #expect(MonthlySummaryMath.shiftMonth(date("2026-01-01"), by: -1) == date("2025-12-01"))
        #expect(MonthlySummaryMath.shiftMonth(date("2025-12-01"), by: 1) == date("2026-01-01"))
    }

    @Test func `keeps cents and negative changes without inventing rates from zero or negative baselines`() {
        #expect(MonthlySummaryMath.change(12501, 10000).difference == 2501)
        let percent = MonthlySummaryMath.change(12501, 10000).percent ?? 0
        #expect(abs(percent - 25.01) < 0.000_001)
        #expect(MonthlySummaryMath.change(-500, 1000) == .init(difference: -1500, percent: -150))
        #expect(MonthlySummaryMath.change(100, 0).percent == nil)
        #expect(MonthlySummaryMath.change(100, -100).percent == nil)
        #expect(MonthlySummaryMath.change(0, 0).percent == 0)
    }

    @Test func `compares the selected month and the preceding two periods with short months and year boundaries`() {
        #expect(periods("2026-03-01", "2026-03-31").map(\.dateTo) == [date("2026-03-31"), date("2026-02-28"), date("2026-01-31")])
        #expect(periods("2026-01-01", "2026-01-22").map(\.dateTo) == [date("2026-01-22"), date("2025-12-22"), date("2025-11-22")])
        #expect(periods("2024-03-01", "2026-10-22").map(\.dateTo) == [date("2024-03-31"), date("2024-02-29"), date("2024-01-31")])
    }

    @Test func `every period starts on the first of its month and names it`() {
        let periods = periods("2026-01-15", "2026-01-22")
        #expect(periods.map(\.month) == [date("2026-01-01"), date("2025-12-01"), date("2025-11-01")])
        #expect(periods.map(\.dateFrom) == periods.map(\.month))
    }

    @Test func `a month shorter than today's day stops at its own last day`() {
        #expect(periods("2026-03-01", "2026-03-30").map(\.dateTo) == [date("2026-03-30"), date("2026-02-28"), date("2026-01-30")])
    }
}
