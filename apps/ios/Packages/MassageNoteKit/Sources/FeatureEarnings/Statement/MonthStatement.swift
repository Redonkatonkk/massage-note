import MNCore
import MNModels

/// The month view (tech spec 9.8 "按月"): one member's finance summary of the month. The money is its
/// `personalIncome`, which counts like the day statement, so the days here add up to 当月收入 and each one matches the
/// day it opens. The summary's own totals give only the record counts.
nonisolated struct MonthStatement: Equatable, Sendable {
    struct Day: Equatable, Sendable {
        var businessDate: BusinessDate
        /// 0 on a day with nothing but a handoff split.
        var recordCount: Int
        /// Nil when the server does not send the member's income.
        var incomeCents: Cents?
    }

    /// The first day of the month shown.
    var month: BusinessDate
    var summary: FinanceSummaryResponse

    var income: FinanceSummaryResponse.PersonalIncome? { summary.personalIncome }
    /// Records waiting for payment: in the count of records, not in the income.
    var pendingCount: Int { summary.totals.incompleteRecordCount }

    /// The days with records or income, latest first.
    var days: [Day] {
        let counts = Dictionary(summary.days.map { ($0.businessDate, $0.recordCount) }, uniquingKeysWith: +)
        let incomes = income.map { Dictionary($0.days.map { ($0.businessDate, $0.totalIncomeCents) }, uniquingKeysWith: +) }
        return Set(counts.keys).union(incomes?.keys.map(\.self) ?? []).sorted(by: >).map { date in
            Day(businessDate: date, recordCount: counts[date] ?? 0, incomeCents: incomes.map { $0[date] ?? 0 })
        }
    }

    /// The last day the month's summary covers: today in the current month, else the month's last day.
    static func lastDay(of month: BusinessDate, today: BusinessDate) -> BusinessDate {
        month.monthKey == today.monthKey ? today : month.endOfMonth
    }
}
