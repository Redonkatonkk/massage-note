import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// The `SampleData` constants agree with their own records under the server's formulas.
struct SampleDataTests {
    private func sum(_ records: [WorkRecord], _ value: (WorkRecord) -> Cents?) -> Cents {
        records.reduce(0) { $0 + (value($1) ?? 0) }
    }

    private func services(_ records: [WorkRecord]) -> [WorkRecord] {
        records.filter { $0.status != .placeholder }
    }

    @Test func `row statistics add up their records`() {
        for row in SampleData.board.rows {
            let records = services(row.workRecords)
            let stats = row.statistics
            #expect(stats.recordCount == records.count)
            #expect(stats.grossFeeBaseCents == sum(records) { $0.grossFeeBaseCents })
            #expect(stats.discountedFeePerformanceCents == sum(records) { $0.discountedFeePerformanceCents })
            #expect(stats.totalTipCents == sum(records) { $0.totalTipCents })
            #expect(stats.totalLargeFeeWageCents == sum(records) { $0.totalLargeFeeWageCents })
            #expect(stats.employeeIncomeCents == stats.totalLargeFeeWageCents + stats.totalTipCents)
            #expect(stats.giftCardRedemptionCents == sum(records) { $0.giftCardServiceCents } + sum(records) { $0.giftCardTipCents })
            #expect(
                stats.storeIncomeCents == stats.discountedFeePerformanceCents - stats.giftCardRedemptionCents
                    + stats.totalTipCents - stats.employeeIncomeCents,
            )
        }
    }

    @Test func `day statistics add up rows and sales`() {
        let day = SampleData.board.statistics
        let rows = SampleData.board.rows.map(\.statistics)
        let sales = SampleData.board.giftCardSales.reduce(0) { $0 + $1.amountCents }
        #expect(day.recordCount == rows.reduce(0) { $0 + $1.recordCount })
        #expect(day.employeeIncomeCents == rows.reduce(0) { $0 + $1.employeeIncomeCents })
        #expect(day.giftCardSalesAmountCents == sales)
        #expect(day.storeIncomeCents == rows.reduce(0) { $0 + $1.storeIncomeCents } + sales)
        let gift = sum(SampleData.records) { $0.giftCardServiceCents }
        #expect(day.revenueCents == day.discountedFeePerformanceCents + sales - gift)
        let types = services(SampleData.records).map(\.customerType)
        #expect(day.customerTypeCounts == CustomerTypeCounts(
            newCount: types.filter { $0 == .new }.count,
            returningCount: types.filter { $0 == .returning }.count,
            unmarkedCount: types.filter { $0 == nil }.count,
        ))
        let drawer = day.cashBalance?.breakdown
        #expect(day.cashBalance?.balanceCents == drawer.map { $0.openingCents + $0.serviceReceiptsCents - $0.payrollPaidCents })
        #expect(drawer?.payrollPaidCents == drawer?.payments.reduce(0) { $0 + $1.amountCents })
        #expect(SampleData.employeeBoard.statistics.cashBalance == nil)
        #expect(SampleData.employeeBoard.rows == SampleData.board.rows)
    }

    @Test func `closing totals follow the records`() {
        let preview = SampleData.closingPreview
        for employee in preview.employees {
            let records = services(SampleData.records.filter { $0.employeeMembershipId == employee.membershipId })
            let confirmed = records.filter { $0.status == .confirmed }
            let cashRecords = confirmed.filter { ($0.cashServiceCents ?? 0) > 0 }
            #expect(employee.customerTotalPaidCents == sum(records) { $0.customerTotalPaidCents })
            #expect(employee.cashToSubmitToStoreCents == sum(cashRecords) { $0.grossFeeBaseCents } * 4 / 10)
            #expect(employee.cashLargeFeeDividendCents + employee.cardLargeFeeDividendCents == sum(confirmed) { $0.totalLargeFeeWageCents })
            #expect(employee.cashTipDividendCents == sum(confirmed) { $0.cashTipCents })
            #expect(employee.cardTipDividendCents == sum(confirmed) { $0.cardTipCents } + sum(confirmed) { $0.giftCardTipCents })
        }
        let totals = preview.storeTotals
        #expect(totals.itemCount == totals.recordCount + totals.giftCardSaleCount)
        #expect(totals.customerTotalPaidCents == preview.employees.reduce(0) { $0 + $1.customerTotalPaidCents } + totals
            .giftCardSalesAmountCents)
        #expect(preview.warningCount == preview.warnings.reduce(0) { $0 + $1.count })
        #expect(totals.storeIncomeCents == SampleData.board.statistics.storeIncomeCents)
        let cashChange = SampleData.cashSettlements.rows.reduce(0) { $0 + $1.cashServiceCents - $1.cashAllocatedServiceWageCents }
        #expect(totals.cashChangeCents == totals.giftCardSaleCashCents + cashChange)
    }

    @Test func `cash rows match the closing preview`() {
        let closing = Dictionary(uniqueKeysWithValues: SampleData.closingPreview.employees.map { ($0.membershipId, $0) })
        for row in SampleData.cashSettlements.rows {
            #expect(row.cashReceivedCents == row.cashServiceCents + row.cashTipCents)
            #expect(row.cashRetainedCents == row.cashAcquiredServiceWageCents + row.cashTipCents)
            #expect(row.cashToSubmitToStoreCents == row.cashServiceCents - row.cashAcquiredServiceWageCents)
            #expect(row.cashAllocatedServiceWageCents == closing[row.membershipId]?.cashLargeFeeDividendCents)
            #expect(row.cashTipCents == closing[row.membershipId]?.cashTipDividendCents)
            #expect(row.status == .unsettled)
        }
    }

    @Test func `mei earnings`() {
        let earnings = SampleData.meiEarnings
        let confirmed = SampleData.meiRecords.filter { $0.status == .confirmed }
        #expect(earnings.employee.confirmedLargeFeeWageCents == earnings.employee.cashLargeFeeDividendCents + earnings.employee
            .cardLargeFeeDividendCents)
        #expect(earnings.employee.confirmedTipWageCents == earnings.employee.cashTipDividendCents + earnings.employee.cardTipDividendCents)
        #expect(earnings.employee.confirmedIncomeCents == sum(confirmed) { $0.employeeTotalIncomeCents })
        #expect(earnings.dailySettlementPayoutCents == earnings.employee.confirmedLargeFeeWageCents + earnings.employee
            .cardTipDividendCents)
        #expect(earnings.records.map(\.id) == SampleData.meiRecords.map(\.id))
        #expect(earnings.records.last?.employeeIncomeCents == nil)
        #expect(earnings.warningCount == earnings.warnings.reduce(0) { $0 + $1.count })
    }

    @Test func `month summary adds up its days`() {
        let summary = SampleData.monthSummary
        let totals = summary.totals
        let days = summary.days
        #expect(days.count == 18)
        #expect(days.map(\.businessDate) == days.map(\.businessDate).sorted(by: >))
        for value in [\FinanceTotals.recordCount, \.itemCount, \.incompleteRecordCount, \.giftCardSaleCount] {
            #expect(totals.totals[keyPath: value] == days.reduce(0) { $0 + $1.totals[keyPath: value] })
            #expect(totals.totals[keyPath: value] >= summary.employees.reduce(0) { $0 + $1.totals[keyPath: value] })
        }
        let money: [KeyPath<FinanceTotals, Cents>] = [
            \.grossFeeBaseCents, \.discountedFeePerformanceCents, \.actualServiceCollectedCents, \.totalTipCents,
            \.customerTotalPaidCents, \.storeIncomeCents, \.employeeIncomeCents, \.cashAcquiredServiceWageCents,
        ]
        for value in money {
            #expect(totals.totals[keyPath: value] == days.reduce(0) { $0 + $1.totals[keyPath: value] })
        }
        #expect(totals.recordCount == summary.employees.reduce(0) { $0 + $1.recordCount })
        #expect(totals.storeIncomeCents == summary.employees.reduce(0) { $0 + $1.storeIncomeCents } + totals.giftCardSalesAmountCents)
        #expect(totals.totalTurnoverCents == totals.discountedFeePerformanceCents + totals.giftCardSalesAmountCents - totals
            .giftCardRedemptionCents)
        #expect(totals.giftCardNetIncomeCents == totals.giftCardSalesAmountCents - totals.giftCardRedemptionCents)
        #expect(totals.totalIncomeCents == totals.storeIncomeCents - totals.creditCardFeeCents)
        #expect(totals.employerOwesCents == summary.balances.reduce(0) { $0 + $1.employerOwesCents })
        #expect(days[0].totals.storeIncomeCents == SampleData.board.statistics.storeIncomeCents)
        #expect(summary.serviceAverages?
            .incomePerOrderCents == (totals.totalIncomeCents * 2 + totals.recordCount) / (totals.recordCount * 2))
    }

    @Test func `analytics agrees with its days`() throws {
        let analytics = SampleData.analytics
        let revenue = SampleData.analyticsRevenue
        let trends = try #require(analytics.trends)
        #expect(analytics.days.count == 30)
        #expect(revenue.reduce(0, +) == 3_162_725)
        #expect(trends.revenue30.current.value?.cents == rounded(revenue.reduce(0, +), 30))
        #expect(trends.revenue7.current.value?.cents == rounded(revenue.suffix(7).reduce(0, +), 7))
        #expect(trends.revenue7.previous.value?.cents == rounded(revenue[16 ..< 23].reduce(0, +), 7))
        #expect(analytics.days.last?.averageCents?.cents == trends.revenue7.current.value?.cents)
        #expect(analytics.days.last?.average30Cents?.cents == trends.revenue30.current.value?.cents)
        #expect(analytics.days.reduce(0) { $0 + $1.count } == 372)
        for weekday in analytics.weekdays {
            let amounts = analytics.days.filter { $0.businessDate.weekdayIndex == weekday.weekday }.compactMap(\.revenueCents?.cents)
            #expect(weekday.averageCents?.cents == rounded(amounts.reduce(0, +), amounts.count))
        }
        for (index, day) in analytics.days.enumerated() {
            #expect(day.hours.reduce(0, +) == day.count)
            #expect(day.cumulativeAverageCents?.cents == rounded(revenue.prefix(index + 1).reduce(0, +), index + 1))
        }
        #expect(analytics.hours.reduce(0) { $0 + $1.count } == 372)
        #expect(analytics.weekdayComparison.weekdays.map(\.averageCents) == analytics.weekdays.map(\.averageCents))
    }

    @Test func identities() {
        #expect(SampleData.ownerMe.memberships.first?.role == .owner)
        #expect(SampleData.employeeMe.memberships.first?.role == .employee)
        #expect(SampleData.members.map(\.displayName) == ["Helen", "Mei Lin", "Anna Chen", "Grace Wu"])
        #expect(SampleData.board.rows.map(\.position) == [BoardPosition("1"), BoardPosition("2"), BoardPosition("3")])
        #expect(SampleData.currentBusinessDay.businessDate.weekdayIndex == 4)
        #expect(SampleData.catalog.serviceItems.flatMap(\.priceOptions).count == 5)
        #expect(SampleData.records.count == 10)
    }

    /// `roundSignedHalfUp` for positive amounts.
    private func rounded(_ total: Cents, _ count: Int) -> Cents {
        (total * 2 + count) / (count * 2)
    }
}
