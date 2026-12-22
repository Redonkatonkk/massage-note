import Foundation
import MNCore

/// The monthly page's comparison periods and month-over-month change, ported from
/// `apps/web/app/finance/monthly-summary.ts` (`shiftMonth`, `monthlyComparisonPeriods`, `monthlyChange`). These are
/// the module's only client-side calculations (tech spec 4.6); tests port `monthly-summary.test.ts`.
nonisolated enum MonthlySummaryMath {
    /// One month of the comparison: its first day and the dates its summary covers.
    struct Period: Hashable, Sendable {
        /// The first day of the month.
        let month: BusinessDate
        let dateFrom: BusinessDate
        let dateTo: BusinessDate
    }

    /// `monthlyChange`: the difference and the percentage against the previous value. The percentage is nil for a
    /// zero or negative baseline, except that two equal values are 0%.
    struct Change: Equatable, Sendable {
        let difference: Double
        let percent: Double?
    }

    /// The first day of the month `offset` months from `month`'s (web `shiftMonth`).
    static func shiftMonth(_ month: BusinessDate, by offset: Int) -> BusinessDate {
        month.startOfMonth.adding(months: offset)
    }

    /// The selected month and the two before it (web `monthlyComparisonPeriods`). While the selected month is
    /// today's month, all three stop at today's day of the month, capped at each month's last day; a past month
    /// compares three complete months. The first period is the selected month's own summary range.
    static func comparisonPeriods(month: BusinessDate, today: BusinessDate) -> [Period] {
        let selected = month.startOfMonth
        let partial = selected.monthKey == today.monthKey
        return [0, -1, -2].map { offset in
            let first = shiftMonth(selected, by: offset)
            let end = first.endOfMonth
            let dateTo = partial ? BusinessDate(year: first.year, month: first.month, day: min(today.day, end.day)) : end
            return Period(month: first, dateFrom: first, dateTo: dateTo)
        }
    }

    /// Web `monthlyChange(current, previous)`: a zero or negative baseline has no meaningful growth percentage.
    static func change(_ current: Double, _ previous: Double) -> Change {
        let percent: Double? = if previous > 0 {
            (current - previous) / previous * 100
        } else {
            current == previous ? 0 : nil
        }
        return Change(difference: current - previous, percent: percent)
    }
}
