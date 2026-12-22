import Dependencies
@testable import FeatureEarnings
import Foundation
import MNCore
import MNModels
import MNSession
import MNTestSupport
import Testing

/// `EarningsModel` (tech spec 9.8, design doc 5.4) against a fake server: the day statement with its month to date, the
/// month view, realtime re-reads, the owner's page and navigation.
struct EarningsModelTests {
    private static let today = SampleData.businessDate

    // MARK: Day reads

    @Test func `the day view is one request, the member preview with its month to date`() async throws {
        let harness = EarningsHarness()
        let model = harness.earnings()
        await model.appear()

        #expect(await harness.previewReads == [EarningsHarness.read(Self.today)])
        #expect(await harness.summaryReads == 0)

        let statement = try #require(model.day.value)
        #expect(statement.date == Self.today)
        #expect(statement.preview.employee.confirmedIncomeCents == 22300)
        #expect(statement.sourceRows.map(\.monthToDateCents) == [61200, 284_550, 345_750])
        #expect(statement.pendingCount == 1)
        #expect(statement.showsCashDue)
        #expect(statement.cash.dueCents == 3000)
        #expect(!statement.cash.isSettled)
        #expect(model.dayLoadedAt == SampleData.serverTime)
    }

    @Test func `each day is read once and again on pull to refresh`() async {
        let harness = EarningsHarness()
        let model = harness.earnings()
        await model.appear()
        await model.appear()
        #expect(await harness.previewReads.count == 1)

        model.stepDay(by: -1)
        await model.appear()
        #expect(await harness.previewReads.last == EarningsHarness.read(Self.today.adding(days: -1)))

        await model.refresh()
        #expect(await harness.previewReads.count == 3)
    }

    @Test func `a change about the board reads the visible view again and the other one when it is shown`() async {
        let harness = EarningsHarness()
        let model = harness.earnings()
        model.setMode(.month)
        await model.appear()
        model.setMode(.day)
        await model.appear()
        let listening = Task { await model.observeChanges() }
        defer { listening.cancel() }
        await harness.settle()

        let bus = harness.context.changeBus
        bus.publish(.entity(type: "employee_closing_delivery", businessDate: Self.today, revision: 5))
        bus.publish(.entity(type: "lost_customer", businessDate: Self.today, revision: 6))
        await harness.settle()
        #expect(await harness.previewReads.count == 1)

        bus.publish(.entity(type: "work_record", businessDate: Self.today, revision: 7))
        #expect(await harness.eventually { await harness.previewReads.count == 2 })
        #expect(await harness.summaryReads == 1)

        model.setMode(.month)
        await model.appear()
        #expect(await harness.summaryReads == 2)
        await model.appear()
        #expect(await harness.summaryReads == 2)
    }

    @Test func `a change that arrived while the page was covered is read once on the way back`() async {
        let harness = EarningsHarness()
        let model = harness.earnings()
        await model.appear()
        let first = Task { await model.observeChanges() }
        await harness.settle()
        first.cancel()
        await harness.settle()

        harness.context.changeBus.publish(.entity(type: "work_record", businessDate: Self.today, revision: 7))
        await harness.settle()
        #expect(await harness.previewReads.count == 1)

        await model.appear()
        let second = Task { await model.observeChanges() }
        defer { second.cancel() }
        #expect(await harness.eventually { await harness.previewReads.count == 2 })
        await harness.settle()
        #expect(await harness.previewReads.count == 2)
    }

    @Test func `a failed read shows the error and a failed reload keeps the statement`() async {
        let harness = EarningsHarness()
        await harness.server.failReads(with: .networkDown)
        let model = harness.earnings()
        await model.appear()
        #expect(model.day.error == .networkDown)
        #expect(model.day.value == nil)

        await harness.server.failReads(with: nil)
        await model.reload()
        #expect(model.day.error == nil)
        #expect(model.day.value?.date == Self.today)

        await harness.server.failReads(with: .networkDown)
        await model.reload()
        #expect(model.day.error == .networkDown)
        #expect(model.day.value?.date == Self.today)
    }

    // MARK: The owner's page

    @Test func `the owner's own page has no cash line`() async {
        let harness = EarningsHarness(membership: EarningsHarness.owner, preview: .owner)
        let model = harness.earnings()
        #expect(model.statementRole == .owner)
        await model.appear()
        #expect(await harness.previewReads == [EarningsHarness.read(Self.today, SampleData.ID.owner)])
        #expect(model.day.value?.showsCashDue == false)
    }

    @Test func `an employee's page shows the cash line before and after the read`() async {
        let harness = EarningsHarness()
        let model = harness.earnings()
        #expect(model.statementRole == .employee)
        await model.appear()
        #expect(model.day.value?.showsCashDue == true)
    }

    // MARK: Month view

    @Test func `the month is one summary of me without filters, and its days add up to the total`() async throws {
        let harness = EarningsHarness()
        let model = harness.earnings()
        model.setMode(.month)
        #expect(model.month == Self.today.startOfMonth)
        await model.appear()
        await model.appear()

        #expect(await harness.server.summaryTargets == ["ALL 2026-12-01…2026-12-18 \(SampleData.ID.mei)"])
        #expect(await harness.server.summaryQueries.allSatisfy { $0.amountType == .all && $0.highlightFilter == .all })
        #expect(await harness.previewReads.isEmpty)
        let month = try #require(model.monthStatement.value)
        #expect(month.income?.totalIncomeCents == 345_750)
        #expect(month.days.map(\.businessDate) == month.days.map(\.businessDate).sorted(by: >))
        #expect(month.days.first == .init(businessDate: Self.today, recordCount: 4, incomeCents: 22300))
        #expect(month.days.compactMap(\.incomeCents).reduce(0, +) == month.income?.totalIncomeCents)
        #expect(month.pendingCount == 1)
    }

    /// What this page showed before the server sent `monthToDate` and `personalIncome` did not agree.
    @Test func `the month, the month to date and today's row are one count`() async throws {
        let harness = EarningsHarness()
        let model = harness.earnings()
        await model.appear()
        model.setMode(.month)
        await model.appear()

        let day = try #require(model.day.value)
        let month = try #require(model.monthStatement.value)
        #expect(day.sourceRows.last?.monthToDateCents == month.income?.totalIncomeCents)
        #expect(day.preview.employee.confirmedIncomeCents == month.days.first?.incomeCents)
    }

    @Test func `an earlier month covers its whole month and opens a day in the day view`() async {
        let harness = EarningsHarness()
        let model = harness.earnings()
        model.setMode(.month)
        await model.appear()
        model.stepMonth(by: -1)
        #expect(model.month == BusinessDate(year: 2026, month: 11, day: 1))
        // December's numbers never stand under November.
        #expect(model.monthStatement.value == nil)
        await model.appear()
        #expect(await harness.server.summaryTargets.last == "ALL 2026-11-01…2026-11-30 \(SampleData.ID.mei)")

        let day = BusinessDate(year: 2026, month: 11, day: 20)
        model.select(day)
        #expect(model.mode == .day)
        #expect(model.date == day)
        await model.appear()
        #expect(await harness.previewReads == [EarningsHarness.read(day)])
        #expect(await harness.summaryReads == 2)
    }

    // MARK: Navigation

    @Test func `the pickers stop at today`() {
        let harness = EarningsHarness()
        let model = harness.earnings()
        #expect(model.date == Self.today)
        #expect(!model.canGoToNextDay)
        #expect(model.canGoToPreviousDay)
        model.stepDay(by: 1)
        #expect(model.date == Self.today)
        model.select(Self.today.adding(days: 3))
        #expect(model.date == Self.today)
        #expect(model.dateRange.upperBound == Self.today)

        model.setMode(.month)
        #expect(!model.canGoToNextMonth)
        model.stepMonth(by: 1)
        #expect(model.month == Self.today.startOfMonth)
    }

    @Test func `picking a day closes the calendar and shows that day`() {
        let harness = EarningsHarness()
        let model = harness.earnings()
        model.openCalendar()
        #expect(model.isCalendarPresented)
        #expect(model.calendarMonth == Self.today)
        let day = Self.today.adding(days: -5)
        model.select(day)
        #expect(!model.isCalendarPresented)
        #expect(model.date == day)
        #expect(model.canGoToNextDay)
        #expect(model.day.value == nil)
    }

    @Test func `the calendar's months come from the store's shared cache`() async {
        let harness = EarningsHarness()
        let model = harness.earnings()
        model.openCalendar()
        await model.loadCalendarMonth()
        #expect(model.calendarMarks == SampleData.openWorkDates)
        #expect(!model.isCalendarLoading)
        await model.loadCalendarMonth()
        model.openCalendar()
        #expect(model.calendarMarks == SampleData.openWorkDates)
        #expect(await harness.server.calendarReads == ["2026-12-01 2026-12-31"])
    }
}
