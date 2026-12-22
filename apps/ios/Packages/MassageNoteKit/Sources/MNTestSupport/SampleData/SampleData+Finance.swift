import Foundation
import MNCore
import MNModels

public extension SampleData {
    /// One closed December day: the sample day without Mei's pending record (8 records, gift card #1042-style sale).
    static let closedDayTotals = FinanceTotals(
        itemCount: 9,
        recordCount: 8,
        giftCardSaleCount: 1,
        mainServiceAmountCents: 72000,
        grossFeeBaseCents: 72000,
        discountTotalCents: 1000,
        discountedFeePerformanceCents: 71000,
        actualServiceCollectedCents: 71000,
        cashServiceCents: 10000,
        cardServiceCents: 50000,
        giftCardServiceCents: 11000,
        cashTipCents: 5800,
        cardTipCents: 7800,
        totalTipCents: 13600,
        customerTotalPaidCents: 94600,
        giftCardSaleCardCents: 10000,
        giftCardSalesAmountCents: 10000,
        giftCardRedemptionCents: 11000,
        storeIncomeCents: 26800,
        totalLargeFeeWageCents: 43200,
        employeeIncomeCents: 56800,
        cashAcquiredServiceWageCents: 6000,
    )

    /// Today as finance counts it: pending records are included (wage, no payment).
    static let todayTotals = FinanceTotals(
        itemCount: 10,
        recordCount: 9,
        incompleteRecordCount: 1,
        giftCardSaleCount: 1,
        mainServiceAmountCents: 80000,
        grossFeeBaseCents: 80000,
        discountTotalCents: 1000,
        discountedFeePerformanceCents: 79000,
        actualServiceCollectedCents: 71000,
        cashServiceCents: 10000,
        cardServiceCents: 50000,
        giftCardServiceCents: 11000,
        cashTipCents: 5800,
        cardTipCents: 7800,
        totalTipCents: 13600,
        customerTotalPaidCents: 94600,
        giftCardSaleCardCents: 10000,
        giftCardSalesAmountCents: 10000,
        giftCardRedemptionCents: 11000,
        storeIncomeCents: 30000,
        totalLargeFeeWageCents: 48000,
        employeeIncomeCents: 61600,
        cashAcquiredServiceWageCents: 6000,
    )

    /// December 1–18 for the owner, all members, no filters: 17 closed days like `closedDayTotals` plus today.
    /// Mei and Grace settled their cash share every closed day; nobody has been paid payroll yet.
    static let monthSummary = FinanceSummaryResponse(
        filters: .init(
            dateFrom: BusinessDate(year: 2026, month: 12, day: 1),
            dateTo: businessDate,
            membershipIds: [ID.owner, ID.mei, ID.anna, ID.grace],
        ),
        serviceAverages: .init(
            dailyVisits: 145.0 / 18.0,
            durationMinutes: 10860.0 / 145.0,
            unitPriceCents: 8875,
            incomePerOrderCents: 3173,
        ),
        totals: .init(
            totals: FinanceTotals(
                itemCount: 163,
                recordCount: 145,
                incompleteRecordCount: 1,
                giftCardSaleCount: 18,
                mainServiceAmountCents: 1_304_000,
                grossFeeBaseCents: 1_304_000,
                discountTotalCents: 18000,
                discountedFeePerformanceCents: 1_286_000,
                actualServiceCollectedCents: 1_278_000,
                cashServiceCents: 180_000,
                cardServiceCents: 900_000,
                giftCardServiceCents: 198_000,
                cashTipCents: 104_400,
                cardTipCents: 140_400,
                totalTipCents: 244_800,
                customerTotalPaidCents: 1_702_800,
                giftCardSaleCardCents: 180_000,
                giftCardSalesAmountCents: 180_000,
                giftCardRedemptionCents: 198_000,
                storeIncomeCents: 485_600,
                totalLargeFeeWageCents: 782_400,
                employeeIncomeCents: 1_027_200,
                cashAcquiredServiceWageCents: 108_000,
            ),
            totalTurnoverCents: 1_268_000,
            averageRevenueCents: 70000,
            averageRevenueDayCount: 17,
            giftCardNetIncomeCents: -18000,
            creditCardFeeCents: 25470,
            totalIncomeCents: 460_130,
            settledCashAcquiredWithinRangeCents: 166_600,
            employerOwesCents: 855_800,
        ),
        employees: [meiMonth, graceMonth, annaMonth],
        days: [.init(totals: todayTotals, businessDate: businessDate, dailyTurnoverCents: 78000, totalIncomeCents: 30000)]
            + (1 ... 17).reversed().map { day in
                .init(
                    totals: closedDayTotals,
                    businessDate: BusinessDate(year: 2026, month: 12, day: day),
                    dailyTurnoverCents: 70000,
                    recentClosedRevenue: RecentClosedRevenue(dayCount: day, averageCents: 70000),
                    totalIncomeCents: 26800,
                )
            },
        balances: [
            EmployeeBalance(membershipId: ID.owner, displayName: "Helen", role: .owner, excludedOwner: true),
            balance(ID.mei, "Mei Lin", income: 401_400, settledCash: 102_000),
            balance(ID.anna, "Anna Chen", income: 437_400, settledCash: 0),
            balance(ID.grace, "Grace Wu", income: 183_600, settledCash: 64600),
        ],
    )
}

public extension SampleData {
    /// Mei's own month (December 1–18), as the 按月 view reads it. Her confirmed income is the statement's month to date
    /// ($3,457.50) and today's part its $223.00; the totals above it also hold the wage of her unpaid record. Like
    /// `analytics`, not derived from `monthSummary`.
    static let meiMonthSummary = FinanceSummaryResponse(
        filters: .init(dateFrom: businessDate.startOfMonth, dateTo: businessDate, membershipIds: [ID.mei]),
        totals: .init(
            totals: FinanceTotals(
                recordCount: 55,
                incompleteRecordCount: 1,
                totalTipCents: 72000,
                totalLargeFeeWageCents: 278_550,
                employeeIncomeCents: 350_550,
            ),
            totalTurnoverCents: 0,
            averageRevenueDayCount: 17,
            totalIncomeCents: 0,
        ),
        days: (1 ... 18).reversed().map { day in
            .init(
                totals: FinanceTotals(recordCount: day == 18 ? 4 : 3),
                businessDate: BusinessDate(year: 2026, month: 12, day: day),
                dailyTurnoverCents: 0,
                totalIncomeCents: 0,
            )
        },
        personalIncome: .init(
            largeFeeWageCents: 273_750,
            tipCents: 72000,
            handoffNetCents: 0,
            totalIncomeCents: 345_750,
            days: (1 ... 18).reversed().map { day in
                .init(
                    businessDate: BusinessDate(year: 2026, month: 12, day: day),
                    totalIncomeCents: day == 18 ? 22300 : day == 17 ? 19450 : 19000,
                )
            },
        ),
    )
}

private extension SampleData {
    static let meiMonth = FinanceSummaryResponse.Employee(
        totals: FinanceTotals(
            itemCount: 55,
            recordCount: 55,
            incompleteRecordCount: 1,
            mainServiceAmountCents: 512_000,
            grossFeeBaseCents: 512_000,
            discountedFeePerformanceCents: 512_000,
            actualServiceCollectedCents: 504_000,
            cashServiceCents: 90000,
            cardServiceCents: 414_000,
            cashTipCents: 54000,
            cardTipCents: 45000,
            totalTipCents: 99000,
            customerTotalPaidCents: 603_000,
            storeIncomeCents: 204_800,
            totalLargeFeeWageCents: 307_200,
            employeeIncomeCents: 406_200,
            cashAcquiredServiceWageCents: 54000,
        ),
        membershipId: ID.mei,
        displayName: "Mei Lin",
        role: .employee,
        defaultCommissionBps: 6000,
    )

    static let annaMonth = FinanceSummaryResponse.Employee(
        totals: FinanceTotals(
            itemCount: 54,
            recordCount: 54,
            mainServiceAmountCents: 558_000,
            grossFeeBaseCents: 558_000,
            discountTotalCents: 18000,
            discountedFeePerformanceCents: 540_000,
            actualServiceCollectedCents: 540_000,
            cardServiceCents: 342_000,
            giftCardServiceCents: 198_000,
            cashTipCents: 36000,
            cardTipCents: 66600,
            totalTipCents: 102_600,
            customerTotalPaidCents: 642_600,
            giftCardRedemptionCents: 198_000,
            storeIncomeCents: 7200,
            totalLargeFeeWageCents: 334_800,
            employeeIncomeCents: 437_400,
        ),
        membershipId: ID.anna,
        displayName: "Anna Chen",
        role: .employee,
        defaultCommissionBps: 6000,
    )

    static let graceMonth = FinanceSummaryResponse.Employee(
        totals: FinanceTotals(
            itemCount: 36,
            recordCount: 36,
            mainServiceAmountCents: 234_000,
            grossFeeBaseCents: 234_000,
            discountedFeePerformanceCents: 234_000,
            actualServiceCollectedCents: 234_000,
            cashServiceCents: 90000,
            cardServiceCents: 144_000,
            cashTipCents: 14400,
            cardTipCents: 28800,
            totalTipCents: 43200,
            customerTotalPaidCents: 277_200,
            storeIncomeCents: 93600,
            totalLargeFeeWageCents: 140_400,
            employeeIncomeCents: 183_600,
            cashAcquiredServiceWageCents: 54000,
        ),
        membershipId: ID.grace,
        displayName: "Grace Wu",
        role: .employee,
        defaultCommissionBps: 6000,
    )

    /// Confirmed income minus settled cash; no payroll paid, so the store owes the rest.
    static func balance(_ membershipId: String, _ name: String, income: Cents, settledCash: Cents) -> EmployeeBalance {
        EmployeeBalance(
            membershipId: membershipId,
            displayName: name,
            role: .employee,
            cumulativeEmployeeIncomeCents: income,
            settledCashAcquiredCents: settledCash,
            rawBalanceCents: income - settledCash,
            employerOwesCents: income - settledCash,
        )
    }
}
