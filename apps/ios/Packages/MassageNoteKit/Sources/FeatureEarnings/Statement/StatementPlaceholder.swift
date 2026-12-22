import Foundation
import MNCore
import MNModels
import MNSession

/// Shapes for the first-load skeleton (`LoadableView(sample:)`): drawn redacted, so the numbers never show and the
/// layout does not jump when the real statement arrives. Not business data.
nonisolated enum StatementPlaceholder {
    /// `role` decides whether the cash line is drawn (not for an owner), so it does not vanish on arrival.
    static func day(_ date: BusinessDate, role: StoreRole = .employee) -> DayStatement {
        DayStatement(date: date, preview: preview(date, role: role))
    }

    static func month(_ month: BusinessDate) -> MonthStatement {
        MonthStatement(
            month: month,
            summary: summary(month, days: (0 ..< 3).map { month.adding(days: $0) }),
        )
    }

    private static func preview(_ date: BusinessDate, role: StoreRole) -> EmployeeClosingPreview {
        let totals = ClosingEmployeeTotals(
            membershipId: "",
            displayName: "",
            role: role,
            recordCount: 3,
            grossFeeBaseCents: 0,
            discountTotalCents: 0,
            discountedFeePerformanceCents: 0,
            totalTipCents: 0,
            customerTotalPaidCents: 0,
            totalLargeFeeWageCents: 0,
            employeeIncomeCents: 0,
            incompleteRecordCount: 0,
            cashToSubmitToStoreCents: 0,
            cashLargeFeeDividendCents: 88888,
            cashTipDividendCents: 8888,
            cardLargeFeeDividendCents: 88888,
            cardTipDividendCents: 8888,
        )
        return EmployeeClosingPreview(
            monthToDate: .init(
                dateFrom: date.startOfMonth,
                dateTo: date,
                cashIncomeCents: 888_888,
                nonCashIncomeCents: 888_888,
                totalIncomeCents: 888_888,
            ),
            cashSettlement: .init(status: .unsettled, version: 0),
            storeId: "",
            storeName: "",
            storeTimezone: "UTC",
            businessDate: date,
            isClosed: false,
            hasWarnings: false,
            warningCount: 0,
            employee: .init(
                totals: totals,
                confirmedLargeFeeWageCents: 88888,
                confirmedTipWageCents: 8888,
                confirmedIncomeCents: 888_888,
            ),
            records: (0 ..< 3).map { index in
                EmployeeClosingRecord(
                    id: String(index),
                    status: .confirmed,
                    startAt: date.utcMidnight.addingTimeInterval(Double(index) * 5400),
                    endAt: date.utcMidnight.addingTimeInterval(Double(index) * 5400 + 3600),
                    serviceName: "Service",
                    serviceShortName: "Service",
                    grossFeeBaseCents: 8888,
                    cardServiceCents: 8888,
                    cardTipCents: 888,
                    totalLargeFeeWageCents: 8888,
                    employeeIncomeCents: 8888,
                )
            },
        )
    }

    private static func summary(_ month: BusinessDate, days: [BusinessDate]) -> FinanceSummaryResponse {
        let totals = FinanceTotals(recordCount: 88)
        return FinanceSummaryResponse(
            filters: .init(dateFrom: month, dateTo: month.endOfMonth),
            totals: .init(totals: totals, totalTurnoverCents: 0, averageRevenueDayCount: 0, totalIncomeCents: 0),
            days: days.map { day in
                .init(totals: totals, businessDate: day, dailyTurnoverCents: 0, totalIncomeCents: 0)
            },
            personalIncome: .init(
                largeFeeWageCents: 888_888,
                tipCents: 88888,
                handoffNetCents: 0,
                totalIncomeCents: 888_888,
                days: days.map { .init(businessDate: $0, totalIncomeCents: 88888) },
            ),
        )
    }
}
