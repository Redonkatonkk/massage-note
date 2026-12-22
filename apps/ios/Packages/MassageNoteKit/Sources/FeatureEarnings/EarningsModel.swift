import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import Observation

/// The 收入 tab (tech spec 9.8, design doc 5.4): the signed-in member's own statement by day, and the month's totals
/// and days. Each view is one request; both go through one `RefreshQueue`. Realtime changes that are not
/// board-independent read the visible view again, and the other one when it is shown next (tech spec 8.4).
@MainActor
@Observable
final class EarningsModel {
    enum Mode: Hashable, CaseIterable {
        case day
        case month
    }

    /// What `.task(id:)` watches: a change of view, day or month may need a read.
    struct ReadKey: Hashable {
        var mode: Mode
        var date: BusinessDate
        var month: BusinessDate
    }

    /// The first day the pickers offer. The web has no lower bound; this is before any store's first day.
    static let earliestDate = BusinessDate(year: 2020, month: 1, day: 1)

    let context: StoreContext
    private(set) var mode: Mode = .day
    /// The day the member picked; nil follows the store's current day (which is the device's guess until the
    /// context has read it, and moves on at the business-day cutoff).
    private var pickedDate: BusinessDate?
    private(set) var day: Loadable<DayStatement> = .idle
    private(set) var dayLoadedAt: Date?
    /// The first day of the month view's month.
    private(set) var month: BusinessDate
    private(set) var monthStatement: Loadable<MonthStatement> = .idle
    private(set) var monthLoadedAt: Date?
    var isCalendarPresented = false
    /// The month the calendar sheet shows (its ‹ › buttons move it).
    var calendarMonth: BusinessDate
    private(set) var calendarMarks: OpenWorkDatesResponse?
    private(set) var isCalendarLoading = false

    @ObservationIgnored @Dependency(\.closingClient) private var closingClient
    @ObservationIgnored @Dependency(\.financeClient) private var financeClient
    @ObservationIgnored @Dependency(\.date) private var clock
    /// Hears the store from the first appearance on, also while another tab covers the page.
    @ObservationIgnored private let changes: PageChanges
    /// Views a change has overtaken; a view's next read takes it out.
    @ObservationIgnored private var staleModes: Set<Mode> = []
    @ObservationIgnored private lazy var queue = RefreshQueue { [weak self] in
        guard let self else { return .superseded }
        return try await read()
    }

    init(context: StoreContext) {
        self.context = context
        changes = PageChanges(bus: context.changeBus) { isBoardRelated([$0]) }
        let today = context.currentDay.businessDate
        month = today.startOfMonth
        calendarMonth = today
    }

    var storeID: String { context.storeID }
    var membershipID: String { context.membershipID }
    var today: BusinessDate { context.currentDay.businessDate }
    /// The day of the day view.
    var date: BusinessDate { pickedDate ?? today }
    var readKey: ReadKey { ReadKey(mode: mode, date: date, month: month) }

    /// The days the calendar offers: nothing after today (an employee sees no future work).
    var dateRange: ClosedRange<BusinessDate> { Self.earliestDate ... max(today, Self.earliestDate) }
    var canGoToPreviousDay: Bool { date > Self.earliestDate }
    var canGoToNextDay: Bool { date < today }
    var canGoToPreviousMonth: Bool { month > Self.earliestDate.startOfMonth }
    var canGoToNextMonth: Bool { month < today.startOfMonth }

    /// Whose statement this is, for the first-load skeleton: the owner's own page has no cash line (tech spec 9.8).
    var statementRole: StoreRole {
        day.value?.preview.employee.role ?? context.role
    }

    // MARK: - Navigation

    /// Switches between 按日 and 按月. The month view opens on the day view's month.
    func setMode(_ newMode: Mode) {
        guard newMode != mode else { return }
        if newMode == .month { showMonth(date.startOfMonth) }
        mode = newMode
    }

    func stepDay(by days: Int) {
        select(date.adding(days: days))
    }

    func stepMonth(by months: Int) {
        let target = month.adding(months: months).startOfMonth
        guard target >= Self.earliestDate.startOfMonth, target <= today.startOfMonth else { return }
        showMonth(target)
    }

    /// Another month starts empty: its read may wait for one that is still running, and until then the last month's
    /// numbers would stand under the new title.
    private func showMonth(_ newMonth: BusinessDate) {
        guard newMonth != month else { return }
        month = newMonth
        monthStatement = .idle
        monthLoadedAt = nil
    }

    /// Shows `newDate` in the day view (from the calendar, the steppers or a row of the month view).
    func select(_ newDate: BusinessDate) {
        let clamped = min(max(newDate, Self.earliestDate), max(today, Self.earliestDate))
        isCalendarPresented = false
        mode = .day
        guard clamped != date else { return }
        pickedDate = clamped == today ? nil : clamped
        day = .idle
        dayLoadedAt = nil
    }

    func openCalendar() {
        calendarMonth = date
        calendarMarks = context.calendar.peek(storeID: storeID, month: date)
        isCalendarPresented = true
    }

    // MARK: - Reads

    /// Reads the visible view unless it is current. Runs on appear and whenever `readKey` changes; a change that arrived
    /// while the page was covered is `observeChanges()`'s to read.
    func appear() async {
        guard needsRead else { return }
        _ = try? await queue.requestOwn().value
    }

    /// Retry after a failed read.
    func reload() async {
        _ = try? await queue.requestOwn().value
    }

    /// Pull to refresh: the visible view now, the other one when it is shown next.
    func refresh() async {
        staleModes = Set(Mode.allCases)
        _ = try? await queue.requestOwn().value
    }

    /// Runs while the page is on screen: a change that can show here reads the visible view at once, one missed while
    /// the page was covered on return.
    func observeChanges() async {
        await changes.observe { [weak self] in
            self?.staleModes = Set(Mode.allCases)
            await self?.queue.request()
        }
    }

    /// Reads the calendar sheet's month (`StoreContext.calendar`, tech spec 9.4). A failed month leaves the days
    /// without marks; any day can still be picked.
    func loadCalendarMonth() async {
        let shown = calendarMonth
        if let cached = context.calendar.peek(storeID: storeID, month: shown) {
            calendarMarks = cached
            isCalendarLoading = false
            return
        }
        calendarMarks = nil
        isCalendarLoading = true
        let marks = try? await context.calendar.load(storeID: storeID, month: shown)
        guard shown.monthKey == calendarMonth.monthKey else { return }
        calendarMarks = marks
        isCalendarLoading = false
    }

    private var needsRead: Bool {
        if staleModes.contains(mode) { return true }
        switch mode {
        case .day:
            return day.value?.date != date || day.error != nil
        case .month:
            // The current month's summary ends today, so the next business day needs its own.
            return monthStatement.value?.month != month || monthStatement.error != nil
                || monthStatement.value?.summary.filters.dateTo != MonthStatement.lastDay(of: month, today: today)
        }
    }

    private func read() async throws -> RefreshQueue.Outcome {
        switch mode {
        case .day: try await readDay()
        case .month: try await readMonth()
        }
    }

    private func readDay() async throws -> RefreshQueue.Outcome {
        let date = date
        staleModes.remove(.day)
        day = day.value?.date == date ? day.reloading : .loading(previous: nil)
        do {
            let preview = try await closingClient.memberPreview(storeID, date, membershipID)
            guard date == self.date else { return .superseded }
            day = .loaded(DayStatement(date: date, preview: preview))
            dayLoadedAt = clock.now
            return .applied
        } catch {
            guard date == self.date else { return .superseded }
            day = day.failing(error)
            throw error
        }
    }

    private func readMonth() async throws -> RefreshQueue.Outcome {
        let month = month
        staleModes.remove(.month)
        monthStatement = monthStatement.value?.month == month ? monthStatement.reloading : .loading(previous: nil)
        // One named member and no filters: the server then adds `personalIncome`.
        let query = FinanceQuery(
            dateFrom: month,
            dateTo: MonthStatement.lastDay(of: month, today: today),
            membershipIds: [membershipID],
        )
        do {
            let summary = try await financeClient.summary(storeID, query)
            guard month == self.month else { return .superseded }
            monthStatement = .loaded(MonthStatement(month: month, summary: summary))
            monthLoadedAt = clock.now
            return .applied
        } catch {
            guard month == self.month else { return .superseded }
            monthStatement = monthStatement.failing(error)
            throw error
        }
    }
}
