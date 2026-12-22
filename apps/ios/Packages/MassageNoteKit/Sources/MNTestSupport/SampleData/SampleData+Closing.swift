import Foundation
import MNCore
import MNModels

public extension SampleData {
    /// Mei's pending record blocks closing twice (no payment, no tip); Mei and Grace still owe cash.
    static let closingWarnings = [
        ClosingWarning(code: .pendingPayment, labelZh: "待结账记录", blocking: true, count: 1, recordIds: [ID.record(4)]),
        ClosingWarning(code: .tipMissing, labelZh: "小费尚未确认", blocking: true, count: 1, recordIds: [ID.record(4)]),
        ClosingWarning(code: .cashUnsettled, labelZh: "员工现金尚未结清", blocking: true, count: 2, recordIds: []),
    ]

    /// Mei: $20 of the $50 cash 足疗 goes to the store (40%); $30 cash and $138 card wage are hers.
    static let meiClosingTotals = ClosingEmployeeTotals(
        membershipId: ID.mei,
        displayName: "Mei Lin",
        role: .employee,
        recordCount: 4,
        grossFeeBaseCents: 36000,
        discountTotalCents: 0,
        discountedFeePerformanceCents: 36000,
        totalTipCents: 5500,
        customerTotalPaidCents: 33500,
        totalLargeFeeWageCents: 21600,
        employeeIncomeCents: 27100,
        incompleteRecordCount: 1,
        cashToSubmitToStoreCents: 2000,
        cashLargeFeeDividendCents: 3000,
        cashTipDividendCents: 3000,
        cardLargeFeeDividendCents: 13800,
        cardTipDividendCents: 2500,
    )

    /// Anna: no cash service, so nothing to hand in; her cash tip is still hers.
    static let annaClosingTotals = ClosingEmployeeTotals(
        membershipId: ID.anna,
        displayName: "Anna Chen",
        role: .employee,
        recordCount: 3,
        grossFeeBaseCents: 31000,
        discountTotalCents: 1000,
        discountedFeePerformanceCents: 30000,
        totalTipCents: 5700,
        customerTotalPaidCents: 35700,
        totalLargeFeeWageCents: 18600,
        employeeIncomeCents: 24300,
        incompleteRecordCount: 0,
        cashToSubmitToStoreCents: 0,
        cashLargeFeeDividendCents: 0,
        cashTipDividendCents: 2000,
        cardLargeFeeDividendCents: 18600,
        cardTipDividendCents: 3700,
    )

    /// Grace: same cash 足疗 as Mei.
    static let graceClosingTotals = ClosingEmployeeTotals(
        membershipId: ID.grace,
        displayName: "Grace Wu",
        role: .employee,
        recordCount: 2,
        grossFeeBaseCents: 13000,
        discountTotalCents: 0,
        discountedFeePerformanceCents: 13000,
        totalTipCents: 2400,
        customerTotalPaidCents: 15400,
        totalLargeFeeWageCents: 7800,
        employeeIncomeCents: 10200,
        incompleteRecordCount: 0,
        cashToSubmitToStoreCents: 2000,
        cashLargeFeeDividendCents: 3000,
        cashTipDividendCents: 800,
        cardLargeFeeDividendCents: 4800,
        cardTipDividendCents: 1600,
    )

    /// The open day's closing preview: 4 warnings, $946 paid by customers, $40 cash change.
    static let closingPreview = ClosingPreview(
        storeId: ID.store,
        businessDate: businessDate,
        isClosed: false,
        hasWarnings: true,
        warningCount: 4,
        warnings: closingWarnings,
        employees: [meiClosingTotals, annaClosingTotals, graceClosingTotals],
        storeTotals: ClosingTotals(
            cashChangeCents: 4000,
            itemCount: 10,
            recordCount: 9,
            grossFeeBaseCents: 80000,
            discountTotalCents: 1000,
            discountedFeePerformanceCents: 79000,
            totalTipCents: 13600,
            customerTotalPaidCents: 94600,
            totalLargeFeeWageCents: 48000,
            employeeIncomeCents: 61600,
            incompleteRecordCount: 1,
            giftCardSaleCount: 1,
            giftCardSaleCashCents: 0,
            giftCardSaleCardCents: 10000,
            giftCardSalesAmountCents: 10000,
            giftCardRedemptionCents: 11000,
            storeIncomeCents: 30000,
        ),
    )

    /// Today's cash rows, none settled yet: Mei and Grace keep $30 of their $50 cash service and hand in $20.
    static let cashSettlements = CashSettlementResponse(
        storeId: ID.store,
        businessDate: businessDate,
        rows: [
            cashRow(ID.mei, "Mei Lin", service: 5000, tip: 3000, allocated: 3000),
            cashRow(ID.anna, "Anna Chen", service: 0, tip: 2000, allocated: 0),
            cashRow(ID.grace, "Grace Wu", service: 5000, tip: 800, allocated: 3000),
        ],
    )

    /// Mei's own earnings page: $223 confirmed, $30 cash due today, her three warnings, and the mockup's month to date:
    /// $612.00 cash, $2,845.50 card and gift card, $3,457.50 in all.
    static let meiEarnings = EmployeeClosingPreview(
        monthToDate: .init(
            dateFrom: businessDate.startOfMonth,
            dateTo: businessDate,
            cashIncomeCents: 61200,
            nonCashIncomeCents: 284_550,
            totalIncomeCents: 345_750,
        ),
        handoffEarnings: [],
        dailySettlementEnabled: false,
        dailySettlementPayoutCents: 19300,
        cashSettlement: .init(status: .unsettled, version: 0),
        storeId: ID.store,
        storeName: "Willow Massage",
        storeTimezone: timezone,
        businessDate: businessDate,
        isClosed: false,
        hasWarnings: true,
        warningCount: 3,
        warnings: [
            closingWarnings[0],
            closingWarnings[1],
            ClosingWarning(code: .cashUnsettled, labelZh: "员工现金尚未结清", blocking: true, count: 1, recordIds: []),
        ],
        employee: .init(
            totals: meiClosingTotals,
            confirmedLargeFeeWageCents: 16800,
            confirmedTipWageCents: 5500,
            confirmedIncomeCents: 22300,
        ),
        records: meiRecords.map(closingRecord),
    )
}

private extension SampleData {
    /// Daily settlement off: the employee keeps the acquired cash wage and her cash tips, and hands in the rest.
    static func cashRow(_ membershipId: String, _ name: String, service: Cents, tip: Cents, allocated: Cents) -> CashSettlementRow {
        CashSettlementRow(
            dailySettlementEnabled: false,
            dailySettlementPayoutCents: allocated,
            additionalServiceWagePaidCents: 0,
            nonCashTipPaidCents: 0,
            membershipId: membershipId,
            displayName: name,
            role: .employee,
            cashServiceCents: service,
            cashTipCents: tip,
            cashReceivedCents: service + tip,
            cashAllocatedServiceWageCents: allocated,
            cashAcquiredServiceWageCents: allocated,
            cashWageShortfallCents: 0,
            cashRetainedCents: allocated + tip,
            cashToSubmitToStoreCents: service - allocated,
            status: .unsettled,
            version: 0,
        )
    }

    static func closingRecord(_ record: WorkRecord) -> EmployeeClosingRecord {
        EmployeeClosingRecord(
            serviceSelected: true,
            isHighlighted: record.isHighlighted,
            discountTotalCents: record.discountTotalCents,
            id: record.id,
            status: record.status,
            startAt: record.startAt,
            endAt: record.endAt,
            serviceName: record.serviceSnapshot?.name ?? "",
            serviceShortName: record.serviceSnapshot?.shortName ?? "",
            grossFeeBaseCents: record.grossFeeBaseCents,
            cashServiceCents: record.cashServiceCents,
            cardServiceCents: record.cardServiceCents,
            giftCardServiceCents: record.giftCardServiceCents,
            cashTipCents: record.cashTipCents,
            cardTipCents: record.cardTipCents,
            giftCardTipCents: record.giftCardTipCents,
            totalLargeFeeWageCents: record.totalLargeFeeWageCents,
            totalTipCents: record.totalTipCents,
            employeeIncomeCents: record.employeeTotalIncomeCents,
        )
    }
}
