import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// A closed Willow day (2026-12-17) with everything the demo snapshot lacks: drawer, ranking explanation, payouts.
struct ClosedDayFixtureTests {
    @Test func `closed board with drawer and positions`() throws {
        let board = try Fixture.decode(BoardResponse.self, "board-closed-day")
        #expect(board.isClosed)
        #expect(board.rows.map(\.position) == [BoardPosition("1"), BoardPosition("2"), BoardPosition("2.5")])
        #expect(board.rows[0].cashSettled == true)
        #expect(board.rows[2].cashUnsettled == true)
        #expect(board.rows[0].shifts.first?.clockOutAt == MNJSON.parseDate("2026-12-17T23:02:00.000Z"))
        #expect(board.rows[1].membership.employmentType == .fullTime)
        #expect(board.giftCardSales.first?.serialNumber == "1041")
        let stats = board.statistics
        #expect(stats.storeIncomeCents == 26800)
        #expect(stats.revenueCents == 70000)
        #expect(stats.cashChangeCents == 4000)
        #expect(stats.recentClosedRevenue == RecentClosedRevenue(dayCount: 17, averageCents: 70000))
        #expect(stats.customerTypeCounts == CustomerTypeCounts(newCount: 3, returningCount: 3, unmarkedCount: 2))
        let drawer = try #require(stats.cashBalance)
        #expect(drawer.resetDate == BusinessDate(year: 2026, month: 12, day: 14))
        #expect(drawer.balanceCents == 39000)
        #expect(drawer.breakdown?.payments.count == 7)
        #expect(drawer.breakdown?.payments.first?.kind == .dailySettlement)
        #expect(drawer.breakdown?.workDays?.first?.unpaidCents == 3000)
        #expect(drawer.breakdown?.priorPeriodPayouts?.first?.paymentDates.first?.amountCents == 3000)
    }

    @Test func `ranking explanation`() throws {
        let explanation = try #require(Fixture.decode(BoardResponse.self, "board-closed-day").ranking.explanation)
        #expect(explanation.rule == .fullTimePartTimeRotation)
        #expect(explanation.schemaVersion == 3)
        #expect(explanation.fullTimeRotation?.rule == .fullTimeHead)
        #expect(explanation.fullTimeRotation?.referenceHead?.businessDate == BusinessDate(year: 2026, month: 12, day: 16))
        #expect(explanation.entries.map(\.generatedPosition) == [1, 2, 3])
        #expect(explanation.entries[1].ties?.first?.rule == .employmentType)
        #expect(explanation.entries[2].lastPosition == nil)
        #expect(explanation.entries[2].leaveStartDate == BusinessDate(year: 2026, month: 12, day: 24))
    }

    @Test func `first-to-last explanation`() throws {
        let json = #"{"ruleId":"FIRST_TO_LAST_ROTATION","schemaVersion":5,"generatedAt":"2026-12-17T15:58:00Z","#
            + #""referenceHead":null,"entries":[{"membershipId":"m","displayName":"Mei Lin","lastPosition":3,"#
            + #""lastBusinessDate":"2026-12-16","generatedPosition":1}]}"#
        let explanation = try MNJSON.decoder.decode(RankingExplanation.self, from: Data(json.utf8))
        #expect(explanation.rule == .firstToLastRotation)
        #expect(explanation.referenceHead == nil)
        #expect(explanation.entries[0].employmentType == nil)
        #expect(explanation.entries[0].ties == nil)
        #expect(explanation.entries[0].lastBusinessDate == BusinessDate(year: 2026, month: 12, day: 16))
    }

    /// `personalIncome` of `GET /finance/summary` for one member without filters.
    @Test func `a member's month with a day of nothing but a handoff split`() throws {
        let json = Data("""
        {"largeFeeWageCents": 6000, "tipCents": 500, "handoffNetCents": -200, "totalIncomeCents": 6300,
         "days": [{"businessDate": "2026-12-18", "totalIncomeCents": 6500}, {"businessDate": "2026-12-17", "totalIncomeCents": -200}]}
        """.utf8)
        let income = try JSONDecoder().decode(FinanceSummaryResponse.PersonalIncome.self, from: json)
        #expect(income.totalIncomeCents == 6300)
        #expect(income.days.map(\.businessDate.day) == [18, 17])
        #expect(try Fixture.decode(FinanceSummaryResponse.self, "finance-summary-filtered").personalIncome == nil)
    }

    @Test func `member preview with payout and handoff`() throws {
        let preview = try Fixture.decode(EmployeeClosingPreview.self, "member-closing-preview")
        #expect(preview.isClosed)
        #expect(preview.activeClosing?.cycleNo == 1)
        #expect(preview.cashSettlement.status == .settled)
        #expect(preview.cashSettlement.settledCashCents == 6000)
        #expect(preview.payout?.dailyCashCents == 3000)
        #expect(preview.payout?.revision == "payout-2026-12-01")
        #expect(preview.payout?.cashHandoffCents == 0)
        #expect(preview.handoffEarnings?.first?.amountCents == -2000)
        #expect(preview.handoffEarnings?.first?.fromDrawer == true)
        #expect(preview.employee.displayName == "Mei Lin")
        #expect(preview.employee.cardLargeFeeDividendCents == 13800)
        #expect(preview.employee.confirmedIncomeCents == 20300)
        #expect(preview.monthToDate == .init(
            dateFrom: BusinessDate(year: 2026, month: 12, day: 1),
            dateTo: BusinessDate(year: 2026, month: 12, day: 17),
            cashIncomeCents: 55200,
            nonCashIncomeCents: 268_250,
            totalIncomeCents: 323_450,
        ))
        #expect(preview.records.count == 3)
        #expect(preview.records[0].addons == [EmployeeClosingRecord.Addon(name: "Hot stones", shortName: "热石")])
        #expect(preview.records[2].cashServiceCents == 5000)
        #expect(preview.warnings.isEmpty)
    }

    @Test func `settled and daily cash rows`() throws {
        let rows = try Fixture.decode(CashSettlementResponse.self, "cash-settlements-settled").rows
        #expect(rows.map(\.status) == [.settled, .unsettled, .unsettled])
        #expect(rows[0].settledByDisplayName == "Helen")
        #expect(rows[0].settledAt == MNJSON.parseDate("2026-12-18T03:05:00.000Z"))
        #expect(rows[0].payout?.revision == "payout-2026-12-01")
        #expect(rows[0].note == "已收 $20")
        #expect(rows[2].dailySettlementEnabled == true)
        #expect(rows[2].additionalServiceWagePaidCents == 1800)
        #expect(rows[2].id == rows[2].membershipId)
    }

    @Test func `analytics without a baseline`() throws {
        let analytics = try Fixture.decode(FinanceAnalyticsResponse.self, "analytics-sparse")
        let trends = try #require(analytics.trends)
        #expect(trends.revenue7.status == .noBaseline)
        #expect(trends.revenue7.previous.value == nil)
        #expect(trends.revenue7.changeTenthsPercent == nil)
        #expect(trends.revenue7.direction == nil)
        #expect(trends.records30.current.value?.rawValue == "6.0")
        #expect(trends.income30.status == .zeroBaseline)
        #expect(trends.income30.difference?.cents == -1200)
        #expect(analytics.days.map(\.revenueCents) == [CentsString(45000), nil, nil])
        #expect(analytics.days[1].cumulativeAverageDayCount == 0)
        #expect(analytics.weekdays[0].averageCents == nil)
        #expect(analytics.weekdayComparison.weekdays[1].nonHighlightedAverageCents == 45000)
    }

    @Test func `filtered summary with nulls`() throws {
        let summary = try Fixture.decode(FinanceSummaryResponse.self, "finance-summary-filtered")
        #expect(summary.filters.paymentMethod == .cash)
        #expect(summary.filters.amountType == .tip)
        #expect(summary.filters.highlightFilter == .excludeHighlighted)
        #expect(summary.serviceAverages?.durationMinutes == nil)
        #expect(summary.serviceAverages?.dailyVisits == 0)
        #expect(summary.totals.averageRevenueCents == nil)
        #expect(summary.totals.overpaidCents == 1500)
        #expect(summary.employees.isEmpty)
        #expect(summary.balances.first?.rawBalanceCents == -1500)
        #expect(summary.balances.first?.excludedOwner == false)
    }
}
