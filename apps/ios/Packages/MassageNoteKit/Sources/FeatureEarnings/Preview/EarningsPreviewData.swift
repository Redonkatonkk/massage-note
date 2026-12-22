#if DEBUG
    import Dependencies
    import Foundation
    import MNAPI
    import MNCore
    import MNModels
    import MNSession

    /// Sample data for the `#Preview` blocks (MNTestSupport is for test targets only): a member's Friday with three
    /// paid records and one waiting for payment, like the earnings mockup. Never touches the network.
    nonisolated enum EarningsPreviewData {
        static let date = BusinessDate(year: 2026, month: 12, day: 18)
        static let timeZone = TimeZone(identifier: "America/New_York") ?? .current
        static let storeID = "7a000000-0000-4000-8000-000000000001"
        static let memberID = "7b000000-0000-4000-8000-000000000002"
        /// 18:15 store time on the sample day.
        static let now = Date(timeIntervalSince1970: 1_797_635_700)

        @MainActor static func earningsModel(role: StoreRole = .employee) -> EarningsModel {
            withPreviewDependencies {
                EarningsModel(context: context(role: role))
            }
        }

        @MainActor static func memberStatementModel(settled: Bool = false) -> MemberStatementModel {
            withPreviewDependencies(settled: settled) {
                MemberStatementModel(context: context(role: .owner), membershipID: memberID, displayName: "Mei Lin", date: date)
            }
        }

        @MainActor static func context(role: StoreRole) -> StoreContext {
            let store = StoreSummary(
                id: storeID,
                storeCode: "418203",
                name: "Willow Massage",
                timezone: timeZone.identifier,
                businessCutoffLocal: "22:00",
                globalCommissionBps: 6000,
                status: "ACTIVE",
                version: 1,
            )
            let membership = MembershipSummary(
                id: role == .owner ? "7b000000-0000-4000-8000-000000000001" : memberID,
                role: role,
                displayName: role == .owner ? "Helen" : "Mei Lin",
                isServiceProvider: true,
                store: store,
            )
            return StoreContext(membership: membership, memberships: [membership])
        }

        static func preview(settled: Bool = false) -> EmployeeClosingPreview {
            EmployeeClosingPreview(
                monthToDate: .init(
                    dateFrom: date.startOfMonth,
                    dateTo: date,
                    cashIncomeCents: 61200,
                    nonCashIncomeCents: 284_550,
                    totalIncomeCents: 345_750,
                ),
                dailySettlementEnabled: false,
                cashSettlement: .init(settledCashCents: settled ? 3000 : nil, status: settled ? .settled : .unsettled, version: 0),
                storeId: storeID,
                storeName: "Willow Massage",
                storeTimezone: timeZone.identifier,
                businessDate: date,
                isClosed: false,
                hasWarnings: false,
                warningCount: 0,
                employee: .init(
                    totals: ClosingEmployeeTotals(
                        membershipId: memberID,
                        displayName: "Mei Lin",
                        role: .employee,
                        recordCount: 4,
                        grossFeeBaseCents: 36000,
                        discountTotalCents: 0,
                        discountedFeePerformanceCents: 36000,
                        totalTipCents: 5500,
                        customerTotalPaidCents: 33500,
                        totalLargeFeeWageCents: 16800,
                        employeeIncomeCents: 22300,
                        incompleteRecordCount: 1,
                        cashToSubmitToStoreCents: 2000,
                        cashLargeFeeDividendCents: 3000,
                        cashTipDividendCents: 3000,
                        cardLargeFeeDividendCents: 13800,
                        cardTipDividendCents: 2500,
                    ),
                    confirmedLargeFeeWageCents: 16800,
                    confirmedTipWageCents: 5500,
                    confirmedIncomeCents: 22300,
                ),
                records: [
                    record(1, "Combo", hour: 12, minute: 5, minutes: 90, card: 11000, cardTip: 2500, income: 9100),
                    record(2, "Deep tissue", hour: 13, minute: 50, minutes: 90, card: 12000, cashTip: 2000, income: 9200),
                    record(3, "Foot spa", hour: 15, minute: 40, minutes: 60, cash: 5000, cashTip: 1000, income: 4000),
                    record(4, "Deep tissue", hour: 17, minute: 0, minutes: 60, pending: true),
                ],
            )
        }

        /// A month with a handoff split: 18 days that add up to the total.
        static let monthSummary = FinanceSummaryResponse(
            filters: .init(dateFrom: date.startOfMonth, dateTo: date, membershipIds: [memberID]),
            totals: .init(
                totals: FinanceTotals(recordCount: 55, incompleteRecordCount: 1),
                totalTurnoverCents: 0,
                averageRevenueDayCount: 17,
                totalIncomeCents: 0,
            ),
            days: (1 ... 18).map { day in
                .init(
                    totals: FinanceTotals(recordCount: day == 18 ? 4 : 3),
                    businessDate: BusinessDate(year: 2026, month: 12, day: day),
                    dailyTurnoverCents: 0,
                    totalIncomeCents: 0,
                )
            },
            personalIncome: .init(
                largeFeeWageCents: 271_750,
                tipCents: 72000,
                handoffNetCents: 2000,
                totalIncomeCents: 345_750,
                days: (1 ... 18).map { day in
                    .init(
                        businessDate: BusinessDate(year: 2026, month: 12, day: day),
                        totalIncomeCents: day == 18 ? 22300 : day == 17 ? 19450 : 19000,
                    )
                },
            ),
        )

        @MainActor private static func withPreviewDependencies<Value>(settled: Bool = false, _ make: () -> Value) -> Value {
            withDependencies {
                $0.date.now = now
                $0.timeZone = timeZone
                $0.closingClient.memberPreview = { _, _, _ in preview(settled: settled) }
                $0.closingClient.settle = { _, _, _, _, _ in }
                $0.closingClient.reopen = { _, _, _, _, _ in }
                $0.financeClient.summary = { _, _ in monthSummary }
                $0.boardClient.openWorkDates = { _, _, _ in
                    OpenWorkDatesResponse(
                        dates: [date],
                        closedDates: [.init(date: date.adding(days: -1), discountedFeePerformanceCents: 70000, revenueCents: 70000)],
                    )
                }
            } operation: {
                make()
            }
        }

        private static func record(
            _ number: Int,
            _ service: String,
            hour: Int,
            minute: Int,
            minutes: Int,
            cash: Cents? = nil,
            card: Cents? = nil,
            cashTip: Cents? = nil,
            cardTip: Cents? = nil,
            income: Cents? = nil,
            pending: Bool = false,
        ) -> EmployeeClosingRecord {
            // 18:15 store time is `now`; records are placed relative to it.
            let start = now.addingTimeInterval(Double((hour - 18) * 3600 + (minute - 15) * 60))
            return EmployeeClosingRecord(
                serviceSelected: true,
                isHighlighted: false,
                discountTotalCents: 0,
                id: String(format: "7f000000-0000-4000-8000-%012d", number),
                status: pending ? .pendingPayment : .confirmed,
                startAt: start,
                endAt: start.addingTimeInterval(Double(minutes * 60)),
                serviceName: service,
                serviceShortName: service,
                grossFeeBaseCents: (cash ?? 0) + (card ?? 0),
                cashServiceCents: pending ? nil : cash ?? 0,
                cardServiceCents: pending ? nil : card ?? 0,
                giftCardServiceCents: pending ? nil : 0,
                cashTipCents: pending ? nil : cashTip ?? 0,
                cardTipCents: pending ? nil : cardTip ?? 0,
                giftCardTipCents: pending ? nil : 0,
                totalLargeFeeWageCents: 0,
                employeeIncomeCents: income,
            )
        }
    }
#endif
