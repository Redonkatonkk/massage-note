import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNStrings
import Observation

/// The 月度 page (tech spec 9.10, design doc 5.6): three `summary` reads for the periods `monthlyComparisonPeriods`
/// gives (the chosen month and the two before it, all with every member, payment, amount and highlight, as the web's
/// `monthlyQuery`). The first period is the month's own summary: its totals, the four headline numbers and the
/// employee subtotals. Read on every visit, when the month changes and on pull to refresh; no realtime refresh (tech
/// spec 8.4). A failed comparison month is retried on its own.
@MainActor
@Observable
final class MonthlyModel {
    /// The first month the stepper offers. The web has no lower bound; this is before any store's first day.
    static let earliestMonth = BusinessDate(year: 2020, month: 1, day: 1)

    let context: StoreContext
    /// The first day of the chosen month.
    private(set) var month: BusinessDate
    /// One read per comparison period, in `periods` order: the month, the month before, two months before.
    private(set) var summaries: [Loadable<FinanceSummaryResponse>] = [.idle, .idle, .idle]
    private(set) var loadedAt: Date?

    @ObservationIgnored @Dependency(\.financeClient) private var financeClient
    @ObservationIgnored @Dependency(\.date) private var clock
    /// The period each shown summary answers.
    @ObservationIgnored private var loadedPeriods: [MonthlySummaryMath.Period?] = [nil, nil, nil]
    /// Bumped by every read of a period; an older read's answer is dropped.
    @ObservationIgnored private var generations = [0, 0, 0]

    init(context: StoreContext) {
        self.context = context
        month = context.currentDay.businessDate.startOfMonth
    }

    /// Owners and managers only (AppFeature hides the tab; this guards it again).
    var canView: Bool { context.canManage }
    var today: BusinessDate { context.currentDay.businessDate }
    /// The three periods for `month` on `today` (tech spec 4.6, ported `monthlyComparisonPeriods`).
    var periods: [MonthlySummaryMath.Period] { MonthlySummaryMath.comparisonPeriods(month: month, today: today) }
    /// The chosen month is still running: every period stops at today's day of the month.
    var isPartial: Bool { month.monthKey == today.monthKey }
    var canGoBack: Bool { month > Self.earliestMonth }
    var canGoForward: Bool { month < today.startOfMonth }
    /// What `.task(id:)` watches: the periods change with the month and with the business day.
    var readKey: [MonthlySummaryMath.Period] { periods }

    /// The month's own summary.
    var current: Loadable<FinanceSummaryResponse> { summaries[0] }
    /// The month before, for `较上月`.
    var previous: Loadable<FinanceSummaryResponse> { summaries[1] }

    // MARK: - Choices

    func step(by months: Int) {
        let target = month.adding(months: months).startOfMonth
        month = min(max(target, Self.earliestMonth), today.startOfMonth)
    }

    func goToCurrentMonth() {
        month = today.startOfMonth
    }

    // MARK: - Reads

    /// On every visit to the page and whenever the periods change. A summary of the same period stays until the answer.
    func appear() async {
        await refresh()
    }

    /// Pull to refresh and the page's retry: reads all three periods.
    func refresh() async {
        guard canView else { return }
        await read([0, 1, 2], periods)
    }

    /// The retry beside a comparison month that failed: reads that period alone.
    func retry(period index: Int) async {
        guard canView, periods.indices.contains(index) else { return }
        await read([index], periods)
    }

    private func read(_ indices: [Int], _ periods: [MonthlySummaryMath.Period]) async {
        await withTaskGroup(of: Void.self) { group in
            for index in indices {
                group.addTask { await self.read(index, periods[index]) }
            }
        }
    }

    private func read(_ index: Int, _ period: MonthlySummaryMath.Period) async {
        generations[index] += 1
        let generation = generations[index]
        summaries[index] = loadedPeriods[index] == period ? summaries[index].reloading : .loading(previous: nil)
        let query = FinanceQuery(dateFrom: period.dateFrom, dateTo: period.dateTo)
        do {
            let summary = try await financeClient.summary(context.storeID, query)
            guard generation == generations[index] else { return }
            summaries[index] = .loaded(summary)
            loadedPeriods[index] = period
            if index == 0 { loadedAt = clock.now }
        } catch {
            guard generation == generations[index] else { return }
            if loadedPeriods[index] != period { loadedPeriods[index] = nil }
            summaries[index] = summaries[index].failing(error)
        }
    }

    // MARK: - What the page shows (formatting of server fields)

    /// `12月1日 – 12月18日 · 本月至今`; a past month shows its dates alone.
    var rangeText: String {
        let period = periods[0]
        let range = InsightsFormat.dateRange(period.dateFrom, period.dateTo)
        return isPartial ? tr("%@ · 本月至今", range) : range
    }

    /// The four headline numbers with their change against the month before.
    func metrics(for summary: FinanceSummaryResponse) -> [TrendMetric] {
        MonthlyPresentation.metrics(current: summary, previous: previous)
    }

    /// The comparison table's month columns and rows.
    var comparison: MonthlyComparison {
        MonthlyComparison(periods: periods, summaries: summaries)
    }

    /// The first-load skeleton's shape (drawn redacted).
    var placeholder: FinanceSummaryResponse { MonthlyPresentation.placeholder(periods[0]) }
}
