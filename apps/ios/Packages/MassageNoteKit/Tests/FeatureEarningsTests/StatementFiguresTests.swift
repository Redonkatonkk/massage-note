@testable import FeatureEarnings
import Foundation
import MNCore
import MNModels
import MNSession
import MNTestSupport
import Testing

/// The statement's counting, ordering and table rows (tech spec 4.6, 9.8), with cases from
/// `apps/web/app/employee-closing-statement.test.tsx` and `packages/domain/src/employee-closing-template.ts`.
struct StatementFiguresTests {
    @Test func `pending records are counted, not summed`() {
        #expect(StatementFigures.pendingCount(SampleData.meiEarnings.records) == 1)
        #expect(StatementFigures.pendingCount([]) == 0)
    }

    /// "汇总用服务端金额，卡片保留精确付款、状态和标记": cards by start time (10:00, 12:00, 14:00 in the web case).
    @Test func `records run by start time and keep the server's order on ties`() throws {
        let preview = try Fixture.decode(EmployeeClosingPreview.self, "member-closing-preview")
        let mixed = preview.records[0]
        var pending = preview.records[1]
        pending.startAt = mixed.startAt.addingTimeInterval(-7200)
        var tie = preview.records[2]
        tie.startAt = mixed.startAt

        let ordered = StatementFigures.orderedRecords([mixed, pending, tie])
        #expect(ordered.map(\.id) == [pending.id, mixed.id, tie.id])
    }

    @Test func `the source rows take wages, tips and month to date from the server`() {
        let rows = StatementFigures.sourceRows(SampleData.meiEarnings)
        #expect(rows.map(\.kind) == [.cash, .nonCash, .total])
        #expect(rows.map(\.wageCents) == [3000, 13800, 16800])
        #expect(rows.map(\.tipCents) == [3000, 2500, 5500])
        #expect(rows.map(\.todayCents) == [6000, 16300, 22300])
        #expect(rows.map(\.monthToDateCents) == [61200, 284_550, 345_750])
    }

    @Test func `a server without month to date leaves a dash, never another sum`() {
        var preview = SampleData.meiEarnings
        preview.monthToDate = nil
        let rows = StatementFigures.sourceRows(preview)
        #expect(rows.allSatisfy { $0.monthToDateCents == nil })
        #expect(SourceAmount.text(rows[2].monthToDateCents, withSymbol: true) == "—")

        var summary = SampleData.meiMonthSummary
        summary.personalIncome = nil
        let month = MonthStatement(month: SampleData.businessDate.startOfMonth, summary: summary)
        #expect(month.days.count == 18)
        #expect(month.days.allSatisfy { $0.incomeCents == nil })
    }

    @Test func `a day with nothing but a handoff split is in the month`() {
        var summary = SampleData.meiMonthSummary
        summary.days.removeAll { $0.businessDate.day == 9 }
        let month = MonthStatement(month: SampleData.businessDate.startOfMonth, summary: summary)
        #expect(month.days.count == 18)
        #expect(month.days.first { $0.businessDate.day == 9 } == .init(
            businessDate: BusinessDate(year: 2026, month: 12, day: 9),
            recordCount: 0,
            incomeCents: 19000,
        ))
    }

    /// `DailySnapshotSources` adds the handoff net to the cash row's day total; drawer-paid splits do not count.
    @Test func `the cash row's day total includes the handoff net, without drawer-paid splits`() {
        var preview = SampleData.meiEarnings
        let received = HandoffEarning(
            recordId: SampleData.ID.record(8),
            businessDate: SampleData.businessDate,
            paidBusinessDate: SampleData.businessDate,
            counterpartyName: "Grace Wu",
            amountCents: 2000,
        )
        var paid = received
        paid.amountCents = -500
        var drawer = received
        drawer.amountCents = -700
        drawer.fromDrawer = true
        preview.handoffEarnings = [received, paid, drawer]

        #expect(StatementFigures.handoffNetCents(preview.handoffEarnings ?? []) == 1500)
        let rows = StatementFigures.sourceRows(preview)
        #expect(rows[0].todayCents == 7500)
        #expect(rows[1].todayCents == 16300)
        #expect(rows[2].todayCents == preview.employee.confirmedIncomeCents)
        #expect([received, paid, drawer].map(HandoffKind.init) == [.received, .paid, .paidFromDrawer])
    }

    @Test func `the handoff list falls back to the member totals' copy`() throws {
        var preview = try Fixture.decode(EmployeeClosingPreview.self, "member-closing-preview")
        #expect(StatementFigures.handoffs(preview).map(\.counterpartyName) == ["Grace Wu"])
        preview.employee.totals.handoffEarnings = preview.handoffEarnings
        preview.handoffEarnings = nil
        #expect(StatementFigures.handoffs(preview).map(\.counterpartyName) == ["Grace Wu"])
        preview.employee.totals.handoffEarnings = nil
        #expect(StatementFigures.handoffs(preview).isEmpty)
    }

    @Test func `the month runs to today, an earlier one to its end`() {
        let today = SampleData.businessDate
        #expect(MonthStatement.lastDay(of: today.startOfMonth, today: today) == today)
        let november = BusinessDate(year: 2026, month: 11, day: 1)
        #expect(MonthStatement.lastDay(of: november, today: today) == BusinessDate(year: 2026, month: 11, day: 30))
    }

    @Test func `only the owner's statement drops the cash line`() {
        let employee = DayStatement(date: SampleData.businessDate, preview: SampleData.meiEarnings)
        #expect(employee.showsCashDue)
        var preview = SampleData.meiEarnings
        preview.employee.totals.role = .manager
        #expect(DayStatement(date: SampleData.businessDate, preview: preview).showsCashDue)
        preview.employee.totals.role = .owner
        #expect(!DayStatement(date: SampleData.businessDate, preview: preview).showsCashDue)
    }

    @Test func `table amounts drop the dollar sign except in the total row`() {
        #expect(SourceAmount.text(284_550, withSymbol: false) == "2,845.50")
        #expect(SourceAmount.text(345_750, withSymbol: true) == "$3,457.50")
    }

    @Test func `the month view lists days latest first`() {
        var summary = SampleData.meiMonthSummary
        summary.days.reverse()
        let month = MonthStatement(month: SampleData.businessDate.startOfMonth, summary: summary)
        #expect(month.days.first?.businessDate == SampleData.businessDate)
        #expect(month.days.last?.businessDate == SampleData.businessDate.startOfMonth)
        #expect(month.days.count == 18)
    }
}
