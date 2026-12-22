import Foundation
import MNCore
import MNModels

public extension SampleData {
    /// Mei's row: 4 records, $360 gross, $55 tips, $216 wage.
    static let meiStatistics = BoardStatistics(
        recordCount: 4,
        grossFeeBaseCents: 36000,
        discountTotalCents: 0,
        discountedFeePerformanceCents: 36000,
        totalTipCents: 5500,
        totalLargeFeeWageCents: 21600,
        employeeIncomeCents: 27100,
        giftCardSaleCount: 0,
        giftCardCashCents: 0,
        giftCardCardCents: 0,
        giftCardSalesAmountCents: 0,
        giftCardRedemptionCents: 0,
        storeIncomeCents: 14400,
    )

    /// Anna's row: the $110 gift card redemption leaves the store $4.
    static let annaStatistics = BoardStatistics(
        recordCount: 3,
        grossFeeBaseCents: 31000,
        discountTotalCents: 1000,
        discountedFeePerformanceCents: 30000,
        totalTipCents: 5700,
        totalLargeFeeWageCents: 18600,
        employeeIncomeCents: 24300,
        giftCardSaleCount: 0,
        giftCardCashCents: 0,
        giftCardCardCents: 0,
        giftCardSalesAmountCents: 0,
        giftCardRedemptionCents: 11000,
        storeIncomeCents: 400,
    )

    /// Grace's row: the placeholder does not count.
    static let graceStatistics = BoardStatistics(
        recordCount: 2,
        grossFeeBaseCents: 13000,
        discountTotalCents: 0,
        discountedFeePerformanceCents: 13000,
        totalTipCents: 2400,
        totalLargeFeeWageCents: 7800,
        employeeIncomeCents: 10200,
        giftCardSaleCount: 0,
        giftCardCashCents: 0,
        giftCardCardCents: 0,
        giftCardSalesAmountCents: 0,
        giftCardRedemptionCents: 0,
        storeIncomeCents: 5200,
    )

    /// The whole day: 9 records plus gift card #1042; revenue $780, store income $300.
    static let dayStatistics = BoardResponse.Statistics(
        totals: BoardStatistics(
            recordCount: 9,
            grossFeeBaseCents: 80000,
            discountTotalCents: 1000,
            discountedFeePerformanceCents: 79000,
            totalTipCents: 13600,
            totalLargeFeeWageCents: 48000,
            employeeIncomeCents: 61600,
            giftCardSaleCount: 1,
            giftCardCashCents: 0,
            giftCardCardCents: 10000,
            giftCardSalesAmountCents: 10000,
            giftCardRedemptionCents: 11000,
            storeIncomeCents: 30000,
        ),
        customerTypeCounts: CustomerTypeCounts(newCount: 3, returningCount: 4, unmarkedCount: 2),
        cashBalance: cashBalance,
        revenueCents: 78000,
        totalIncomeCents: 30000,
    )

    /// The drawer since Monday: $200 float + $500 cash service − $240 paid to Mei and Grace (Mon–Thu settlements).
    static let cashBalance = CashBalance(
        enabled: true,
        resetDate: BusinessDate(year: 2026, month: 12, day: 14),
        balanceCents: 46000,
        breakdown: CashBalanceBreakdown(
            openingCents: 20000,
            serviceReceiptsCents: 50000,
            giftCardReceiptsCents: 0,
            retainedTipsCents: 0,
            payrollPaidCents: 24000,
            handoffPaidCents: 0,
            payments: (14 ... 17).flatMap { day in
                [settlementPayment(ID.mei, "Mei Lin", day: day, index: 1), settlementPayment(ID.grace, "Grace Wu", day: day, index: 2)]
            },
        ),
    )

    /// The owner's board for the open day (Mei, Anna, Grace; the owner has no row).
    static let board = BoardResponse(
        id: ID.board,
        storeId: ID.store,
        businessDate: businessDate,
        version: 14,
        isClosed: false,
        rows: [
            row(1, members[1], clockIn: utc(16, 55), statistics: meiStatistics),
            row(2, members[2], clockIn: utc(16, 20), statistics: annaStatistics),
            row(3, members[3], clockIn: utc(17, 0), statistics: graceStatistics),
        ],
        giftCardSales: [giftCardSale],
        nextGiftCardSerialNumber: "1043",
        statistics: dayStatistics,
        ranking: .init(enabled: true, rankedAt: utc(16, 0)),
    )

    /// The same board as Mei sees it: no cash drawer.
    static let employeeBoard: BoardResponse = {
        var copy = SampleData.board
        copy.statistics.cashBalance = nil
        return copy
    }()

    /// December so far: today open, the 1st–17th closed at $700 revenue each.
    static let openWorkDates = OpenWorkDatesResponse(
        dates: [businessDate],
        closedDates: (1 ... 17).map {
            .init(date: BusinessDate(year: 2026, month: 12, day: $0), discountedFeePerformanceCents: 71000, revenueCents: 70000)
        },
    )
}

private extension SampleData {
    /// A member's row with her shift and records.
    static func row(_ position: Int, _ member: StoreMember, clockIn: Date, statistics: BoardStatistics) -> BoardRow {
        BoardRow(
            id: String(format: "7e000000-0000-4000-8000-%012d", position),
            membershipId: member.id,
            position: BoardPosition(String(position)),
            isHidden: false,
            cashSettled: false,
            cashUnsettled: false,
            version: 3,
            membership: .init(
                id: member.id,
                displayName: member.displayName,
                role: member.role,
                isServiceProvider: member.isServiceProvider,
                status: member.status,
                employmentType: member.employmentType,
            ),
            shifts: [
                Shift(
                    id: String(format: "6e000000-0000-4000-8000-%012d", position),
                    membershipId: member.id,
                    clockInAt: clockIn,
                    version: 1,
                ),
            ],
            workRecords: records.filter { $0.employeeMembershipId == member.id },
            statistics: statistics,
        )
    }

    /// A settled $30 cash share (daily settlement off: the acquired cash wage only).
    static func settlementPayment(_ membershipId: String, _ name: String, day: Int, index: Int) -> CashBalancePayment {
        let date = BusinessDate(year: 2026, month: 12, day: day)
        return CashBalancePayment(
            id: String(format: "6f000000-0000-4000-8000-%010d%02d", day, index),
            membershipId: membershipId,
            kind: .dailySettlement,
            date: date,
            paymentDate: date,
            name: name,
            periodStart: date,
            periodEnd: date,
            amountCents: 3000,
        )
    }
}
