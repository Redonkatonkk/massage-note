import Foundation
import MNCore
import MNModels
import MNStrings

/// One day of the revenue calendar (web `analytics-revenue-calendar.tsx`).
nonisolated struct RevenueCalendarDay: Identifiable, Equatable, Sendable {
    let date: BusinessDate
    let isInRange: Bool
    /// `revenueCents`: nil is a day that is not closed (`—`), `0` a closed day without revenue (tech spec 9.10).
    let revenueCents: Cents?

    var id: BusinessDate { date }

    /// The text under the day number: whole dollars, `—` when not closed, nothing outside the range.
    var amount: String? {
        guard isInRange else { return nil }
        return revenueCents.map(Money.wholeDollars) ?? InsightsFormat.missing
    }

    var accessibilityLabel: String {
        let state = if !isInRange {
            tr("不在所选日期内")
        } else if let revenueCents {
            tr("营业额") + " " + Money.usdPrecise(revenueCents)
        } else {
            tr("未日结")
        }
        return "\(InsightsFormat.day(date)), \(state)"
    }
}

/// A month of the revenue calendar: Monday-first blanks, then every day of the month.
nonisolated struct RevenueCalendarMonth: Equatable, Sendable {
    /// The first day of the month shown.
    let month: BusinessDate
    /// Empty cells before the 1st (Monday first, as the app's other calendars).
    let leadingBlanks: Int
    let days: [RevenueCalendarDay]
    let canGoBack: Bool
    let canGoForward: Bool

    /// `month` of `response`'s range; the month steps stay between the range's first and last month.
    init(month: BusinessDate, response: FinanceAnalyticsResponse) {
        let first = month.startOfMonth
        // Only closed days have revenue; a date missing from this map is shown as not closed.
        let closed = response.days.compactMap { day in day.revenueCents.map { (day.businessDate, $0.cents) } }
        let revenue = Dictionary(closed) { _, last in last }
        self.month = first
        leadingBlanks = first.weekdayIndex
        days = (0 ..< first.endOfMonth.day).map { offset in
            let date = first.adding(days: offset)
            let inRange = date >= response.dateFrom && date <= response.dateTo
            return RevenueCalendarDay(date: date, isInRange: inRange, revenueCents: inRange ? revenue[date] : nil)
        }
        canGoBack = first > response.dateFrom.startOfMonth
        canGoForward = first < response.dateTo.startOfMonth
    }

    /// `month` moved into the range's months.
    static func clamp(_ month: BusinessDate, to response: FinanceAnalyticsResponse) -> BusinessDate {
        min(max(month.startOfMonth, response.dateFrom.startOfMonth), response.dateTo.startOfMonth)
    }
}
