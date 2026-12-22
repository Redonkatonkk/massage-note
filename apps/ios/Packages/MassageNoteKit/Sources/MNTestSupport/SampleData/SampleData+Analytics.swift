import Foundation
import MNCore
import MNModels

public extension SampleData {
    /// The mockup's analytics page: 30 closed days from 2026-11-18 to 2026-12-17, all filters off.
    ///
    /// Not derived from the sample day. Weekday averages, the 7-day trend ($1,098.20 vs $1,062.09, +3.4%) and the
    /// 30-day trend are exact for `analyticsRevenue`. `average30Cents` before 12-17 is the mockup's curve, and the first
    /// six 7-day averages assume the days before the range earned their weekday average.
    static let analytics = FinanceAnalyticsResponse(
        dateFrom: analyticsStart,
        dateTo: analyticsStart.adding(days: 29),
        hasData: true,
        trends: analyticsTrends,
        weekdayComparison: WeekdayRevenueComparison(
            hasData: true,
            days: analyticsRevenue.indices.map { index in
                WeekdayRevenueComparison.Day(
                    businessDate: analyticsStart.adding(days: index),
                    highlightedRevenueCents: 11000,
                    nonHighlightedRevenueCents: CentsString(analyticsRevenue[index] - 11000),
                    revenueCents: CentsString(analyticsRevenue[index]),
                )
            },
            weekdays: weekdayAverages.indices.map { weekday in
                WeekdayRevenueComparison.Weekday(
                    weekday: weekday,
                    closedDayCount: weekdayDayCounts[weekday],
                    highlightedAverageCents: 11000,
                    nonHighlightedAverageCents: CentsString(weekdayAverages[weekday] - 11000),
                    averageCents: CentsString(weekdayAverages[weekday]),
                )
            },
        ),
        hours: (0 ..< 24).map { hour in
            .init(hour: hour, count: analyticsRevenue.indices.reduce(0) { $0 + analyticsHours(on: $1)[hour] })
        },
        days: analyticsRevenue.indices.map(analyticsDay),
        weekdays: weekdayAverages.indices.map { weekday in
            let dayIndices = analyticsRevenue.indices.filter { analyticsStart.adding(days: $0).weekdayIndex == weekday }
            return .init(
                weekday: weekday,
                closedDayCount: dayIndices.count,
                calendarDayCount: dayIndices.count,
                averageCents: CentsString(weekdayAverages[weekday]),
                hours: (0 ..< 24).map { hour in dayIndices.reduce(0) { $0 + analyticsHours(on: $1)[hour] } },
            )
        },
    )

    /// Revenue of each closed day from 2026-11-18 (cents; the last seven days are the "this week" bars).
    static let analyticsRevenue: [Cents] = [
        87060, 93325, 114_870, 136_535, 128_285, 77740, 81115,
        90560, 96825, 118_845, 140_235, 131_890, 81240, 84615,
        90560, 96825, 118_095, 140_235, 131_890, 81240, 84615,
        90560, 96825, 122_070, 143_935, 135_495, 84740, 88115,
        94060, 100_325,
    ]

    /// Average revenue per weekday, Monday first: the mockup's bars.
    static let weekdayAverages: [Cents] = [81240, 84615, 90560, 96825, 118_470, 140_235, 131_890]
}

private extension SampleData {
    static let analyticsStart = BusinessDate(year: 2026, month: 11, day: 18)
    /// Wednesday and Thursday occur five times in the range, the other weekdays four.
    static let weekdayDayCounts = [4, 4, 5, 5, 4, 4, 4]
    /// Records per weekday, Monday first (372 in the range).
    static let weekdayRecordCounts = [9, 10, 11, 13, 14, 15, 15]
    static let average7: [Cents] = [
        105_762, 105_262, 104_748, 104_219, 103_704, 103_204, 102_704,
        103_204, 103_704, 104_272, 104_801, 105_316, 105_816, 106_316,
        106_316, 106_316, 106_209, 106_209, 106_209, 106_209, 106_209,
        106_209, 106_209, 106_776, 107_305, 107_820, 108_320, 108_820,
        109_320, 109_820,
    ]
    static let average30: [Cents] = [
        111_044, 111_654, 111_897, 111_746, 111_209, 110_325, 109_165,
        107_821, 106_404, 105_029, 103_809, 102_841, 102_203, 101_944,
        102_080, 102_594, 103_435, 104_525, 105_764, 107_040, 108_237,
        109_247, 109_977, 110_358, 109_588, 108_535, 107_410, 106_415,
        105_716, 105_424,
    ]
    static let cumulativeAverage: [Cents] = [
        87060, 90193, 98418, 107_948, 112_015, 106_303, 102_704,
        101_186, 100_702, 102_516, 105_945, 108_107, 106_040, 104_510,
        103_580, 103_158, 104_036, 106_048, 107_408, 106_099, 105_076,
        104_416, 104_086, 104_836, 106_400, 107_519, 106_675, 106_012,
        105_600, 105_424,
    ]

    static let analyticsTrends = FinanceAnalyticsTrends(
        asOf: analyticsStart.adding(days: 29),
        revenue7: comparison(days: 7, current: "109820", previous: "106209", difference: "3611", change: 34),
        revenue30: comparison(days: 30, current: "105424", previous: "107357", difference: "-1933", change: -18),
        records30: comparison(days: 30, current: "12.4", previous: "11.9", difference: "0.5", change: 42),
        income30: comparison(days: 30, current: "987025", previous: "962010", difference: "25015", change: 26),
    )

    /// Two complete periods ending at the as-of date; the direction follows the sign of the change.
    static func comparison(days: Int, current: TrendValue, previous: TrendValue, difference: TrendValue, change: Int)
        -> FinanceTrendComparison {
        let asOf = analyticsStart.adding(days: 29)
        return FinanceTrendComparison(
            current: .init(dateFrom: asOf.adding(days: 1 - days), dateTo: asOf, closedDayCount: days, value: current),
            previous: .init(
                dateFrom: asOf.adding(days: 1 - 2 * days),
                dateTo: asOf.adding(days: -days),
                closedDayCount: days,
                value: previous,
            ),
            changeTenthsPercent: change,
            difference: difference,
            direction: change > 0 ? .up : change < 0 ? .down : .flat,
            status: .comparable,
        )
    }

    static func analyticsDay(_ index: Int) -> FinanceAnalyticsResponse.Day {
        let date = analyticsStart.adding(days: index)
        return FinanceAnalyticsResponse.Day(
            businessDate: date,
            hours: analyticsHours(on: index),
            count: weekdayRecordCounts[date.weekdayIndex],
            lostCustomerCount: [17: 1, 24: 2][index] ?? 0,
            revenueCents: CentsString(analyticsRevenue[index]),
            averageCents: CentsString(average7[index]),
            averageDayCount: 7,
            average30Cents: CentsString(average30[index]),
            average30DayCount: 30,
            cumulativeAverageCents: CentsString(cumulativeAverage[index]),
            cumulativeAverageDayCount: index + 1,
        )
    }

    /// Starts per local hour: one an hour from 10:00 to 21:00, extras from 10:00 again.
    static func analyticsHours(on index: Int) -> [Int] {
        var hours = Array(repeating: 0, count: 24)
        for record in 0 ..< weekdayRecordCounts[analyticsStart.adding(days: index).weekdayIndex] {
            hours[10 + record % 12] += 1
        }
        return hours
    }
}
