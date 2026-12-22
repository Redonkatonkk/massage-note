import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// Every response the web demo snapshot has (`demo-*.json`, synthetic data from the real API) decodes.
struct DemoFixtureTests {
    @Test func me() throws {
        let me = try Fixture.decode(MeResponse.self, "demo-me")
        #expect(me.phoneE164 == "+12025550100")
        #expect(me.hasPassword == false)
        #expect(me.memberships.first?.role == .owner)
        #expect(me.memberships.first?.store.storeCode == "575045")
        #expect(me.memberships.first?.store.globalCommissionBps == nil)
    }

    @Test func `store details from an older server`() throws {
        let store = try Fixture.decode(StoreDetails.self, "demo-store-details")
        #expect(store.name == "Willow Wellness · Demo")
        #expect(store.globalCommissionBps == 6000)
        #expect(store.closingDefaultLocale == .zhCN)
        #expect(store.ownerMembership?.displayName == "Alex")
        #expect(store.cashSettlementEnabled == nil)
        #expect(store.availableDispatchRules == nil)
    }

    @Test func `catalog and members`() throws {
        let catalog = try Fixture.decode(CatalogResponse.self, "demo-catalog")
        #expect(catalog.serviceItems.count == 5)
        #expect(catalog.serviceItems[0].fullName == "Deep tissue massage")
        #expect(catalog.serviceItems[0].priceOptions[0].priceCents == 10000)
        #expect(catalog.addonItems[0].durationMinutes == 15)
        #expect(catalog.discountItems.count == 2)
        let members = try Fixture.decode([StoreMember].self, "demo-members")
        #expect(members.map(\.displayName) == ["Alex", "Mia", "Anna", "Lily", "David"])
        #expect(members[0].user?.lastName == "Morgan")
        #expect(members[1].user == nil)
        #expect(members[1].dailySettlementEnabled == false)
    }

    @Test func `business days`() throws {
        let current = try Fixture.decode(CurrentBusinessDay.self, "demo-business-day-current")
        #expect(current.businessDate == BusinessDate(year: 2026, month: 10, day: 22))
        #expect(current.timezone == "America/New_York")
        #expect(current.serverTime == MNJSON.parseDate("2026-10-22T20:39:50.898Z"))
        let open = try Fixture.decode(OpenWorkDatesResponse.self, "demo-open-work-dates")
        #expect(open.dates == [BusinessDate(year: 2026, month: 10, day: 22)])
        #expect(open.closedDates.count == 21)
        #expect(open.closedDates[0].revenueCents == 27000)
    }

    @Test func `open board`() throws {
        let board = try Fixture.decode(BoardResponse.self, "demo-board-open")
        #expect(board.isClosed == false)
        #expect(board.rows.map(\.membership.displayName) == ["Alex", "Mia", "Anna", "David", "Lily"])
        #expect(board.rows.map(\.workRecords.count) == [3, 4, 6, 4, 6])
        #expect(board.rows[0].position == BoardPosition("2"))
        #expect(board.statistics.recordCount == 23)
        #expect(board.statistics.revenueCents == 205_000)
        #expect(board.statistics.totalIncomeCents == 105_250)
        #expect(board.statistics.customerTypeCounts == nil)
        #expect(board.statistics.cashBalance == nil)
        let pending = board.rows[2].workRecords.first { $0.status == .pendingPayment }
        #expect(pending?.payment == nil)
        #expect(pending?.totalLargeFeeWageCents == 5500)
        #expect(pending?.businessDate == BusinessDate(year: 2026, month: 10, day: 22))
    }

    @Test func `closed board`() throws {
        let board = try Fixture.decode(BoardResponse.self, "demo-board-closed")
        #expect(board.isClosed)
        #expect(board.businessDate == BusinessDate(year: 2026, month: 10, day: 21))
        #expect(board.statistics.revenueCents == 20000)
        #expect(board.statistics.totalIncomeCents == 8500)
        #expect(board.ranking.enabled == false)
        #expect(board.ranking.explanation == nil)
    }

    @Test func `closing previews`() throws {
        let open = try Fixture.decode(ClosingPreview.self, "demo-closing-preview-warnings")
        #expect(open.warnings.map(\.code) == [.pendingPayment, .tipMissing])
        #expect(open.warnings[0].blocking == true)
        #expect(open.warningCount == 2)
        #expect(open.storeTotals.recordCount == 23)
        #expect(open.storeTotals.storeIncomeCents == 84750)
        #expect(open.storeTotals.cashChangeCents == nil)
        #expect(open.employees[0].cashLargeFeeDividendCents == 12375)
        let closed = try Fixture.decode(ClosingPreview.self, "demo-closing-preview-closed")
        #expect(closed.isClosed)
        #expect(closed.activeClosing?.isForced == true)
        #expect(closed.activeClosing?.closedAt == MNJSON.parseDate("2026-10-22T20:39:50.703Z"))
        #expect(closed.employees.map(\.displayName) == ["Mia", "Anna"])
    }

    @Test func `cash settlements`() throws {
        let rows = try Fixture.decode(CashSettlementResponse.self, "demo-cash-settlements").rows
        #expect(rows.map(\.displayName) == ["Anna", "Alex", "Mia", "David", "Lily"])
        #expect(rows[0].cashAllocatedServiceWageCents == 12375)
        #expect(rows[0].dailySettlementPayoutCents == 12375)
        #expect(rows[0].status == .unsettled)
        #expect(rows[0].settledAt == nil)
        #expect(rows[0].payout == nil)
        let closed = try Fixture.decode(CashSettlementResponse.self, "demo-cash-settlements-closed")
        #expect(closed.businessDate == BusinessDate(year: 2026, month: 10, day: 21))
    }

    @Test func `gift card ledger`() throws {
        let ledger = try Fixture.decode(GiftCardLedgerResponse.self, "demo-gift-card-ledger")
        #expect(ledger.nextSerialNumber == "1002")
        #expect(ledger.onlineAccounts?.isEmpty == true)
        #expect(ledger.sales[0].amountCents == 19000)
        #expect(ledger.sales[0].operator.displayName == "Alex")
        #expect(ledger.sales[0].usageRecords.count == 2)
        #expect(ledger.sales[0].businessDate == BusinessDate(year: 2026, month: 10, day: 15))
    }

    @Test func analytics() throws {
        let analytics = try Fixture.decode(FinanceAnalyticsResponse.self, "demo-analytics")
        #expect(analytics.hasData)
        #expect(analytics.days.count == 85)
        #expect(analytics.hours.count == 24)
        #expect(analytics.weekdays[4].averageCents == 33667)
        let trends = try #require(analytics.trends)
        #expect(trends.asOf == BusinessDate(year: 2026, month: 10, day: 21))
        #expect(trends.revenue7.current.value?.cents == 24071)
        #expect(trends.revenue7.difference?.cents == -9643)
        #expect(trends.revenue7.changeTenthsPercent == -286)
        #expect(trends.revenue7.direction == .down)
        #expect(trends.records30.current.value?.rawValue == "3.2")
        #expect(trends.records30.current.value?.cents == nil)
        #expect(trends.records30.difference?.rawValue == "-0.3")
        #expect(trends.income30.status == .comparable)
        let today = try #require(analytics.days.last)
        #expect(today.revenueCents == nil)
        #expect(today.count == 23)
        #expect(analytics.weekdayComparison.days[0].revenueCents == 24000)
    }

    @Test func `finance summary`() throws {
        let summary = try Fixture.decode(FinanceSummaryResponse.self, "demo-finance-summary")
        #expect(summary.filters.dateFrom == BusinessDate(year: 2026, month: 10, day: 1))
        #expect(summary.filters.paymentMethod == .all)
        #expect(summary.filters.membershipIds.count == 5)
        #expect(summary.totals.recordCount == 87)
        #expect(summary.totals.totalIncomeCents == 527_877)
        #expect(summary.totals.creditCardFeeCents == 11373)
        #expect(summary.totals.totalTurnoverCents == 841_500)
        #expect(summary.totals.averageRevenueCents == 30452)
        #expect(summary.serviceAverages?.unitPriceCents == 9692)
        #expect(summary.employees.count == 5)
        #expect(summary.days[0].businessDate == BusinessDate(year: 2026, month: 10, day: 22))
        #expect(summary.days[0].dailyTurnoverCents == 205_000)
        #expect(summary.days[0].recentClosedRevenue == nil)
        #expect(summary.balances[0].excludedOwner)
    }
}
