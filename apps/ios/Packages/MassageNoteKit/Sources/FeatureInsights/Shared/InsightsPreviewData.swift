#if DEBUG
    import Dependencies
    import Foundation
    import MNAPI
    import MNCore
    import MNModels
    import MNSession

    /// Sample data for the `#Preview` blocks (MNTestSupport is for test targets only): the insights mockup's store on
    /// Friday 2026-12-18, 30 closed days from 11-18. Values are made up in the mockup's shape; nothing is computed the
    /// way the server would. Never touches the network.
    nonisolated enum InsightsPreviewData {
        static let today = BusinessDate(year: 2026, month: 12, day: 18)
        static let timeZone = TimeZone(identifier: "America/New_York") ?? .current
        static let storeID = "7a000000-0000-4000-8000-000000000001"
        /// 18:15 store time on the sample day.
        static let now = Date(timeIntervalSince1970: 1_797_635_700)

        @MainActor static func insightsModel(role: StoreRole = .owner) -> InsightsModel {
            withPreviewDependencies { InsightsModel(context: context(role: role)) }
        }

        @MainActor static func analysisModel(sparse: Bool = false) -> AnalysisModel {
            withPreviewDependencies(sparse: sparse) { AnalysisModel(context: context(role: .owner)) }
        }

        @MainActor static func monthlyModel() -> MonthlyModel {
            withPreviewDependencies { MonthlyModel(context: context(role: .owner)) }
        }

        @MainActor static func giftCardModel() -> GiftCardLedgerModel {
            withPreviewDependencies { GiftCardLedgerModel(context: context(role: .owner)) }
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
                id: "7b000000-0000-4000-8000-000000000001",
                role: role,
                displayName: "Helen",
                isServiceProvider: false,
                store: store,
            )
            return StoreContext(membership: membership, memberships: [membership])
        }

        @MainActor private static func withPreviewDependencies<Value>(sparse: Bool = false, _ make: () -> Value) -> Value {
            withDependencies {
                $0.date.now = now
                $0.timeZone = timeZone
                $0.financeClient.analytics = { _, query in analytics(query, sparse: sparse) }
                $0.financeClient.summary = { _, query in summary(query) }
                $0.salesClient.giftCardLedger = { _ in ledger }
            } operation: {
                make()
            }
        }

        // MARK: - Analysis

        /// The mockup's weekday averages, Monday first.
        static let weekdayAverages: [Cents] = [81240, 84615, 90560, 96825, 118_470, 140_235, 131_890]

        static func analytics(_ query: FinanceAnalyticsQuery, sparse: Bool) -> FinanceAnalyticsResponse {
            let to = query.dateTo ?? today
            let from = query.dateFrom ?? to.adding(days: -29)
            let count = max(from.days(until: to) + 1, 1)
            let days = (0 ..< count).map { index in
                let date = from.adding(days: index)
                let closed = date < today && !(sparse && index % 5 == 2)
                let wave = Int(4600 * sin(Double(count - 1 - index) / 3.4))
                return FinanceAnalyticsResponse.Day(
                    businessDate: date,
                    count: closed ? 12 : 0,
                    revenueCents: closed ? CentsString(weekdayAverages[date.weekdayIndex]) : nil,
                    averageCents: closed ? CentsString(106_000 + wave / 2) : nil,
                    averageDayCount: 7,
                    average30Cents: closed ? CentsString(105_424 + wave) : nil,
                    average30DayCount: 30,
                    cumulativeAverageCents: closed ? CentsString(104_000 + wave / 3) : nil,
                    cumulativeAverageDayCount: index + 1,
                )
            }
            return FinanceAnalyticsResponse(
                dateFrom: from,
                dateTo: to,
                hasData: true,
                trends: sparse ? nil : trends,
                weekdayComparison: WeekdayRevenueComparison(
                    hasData: true,
                    days: days.map { .init(businessDate: $0.businessDate, revenueCents: $0.revenueCents) },
                    weekdays: weekdayAverages.indices.map { weekday in
                        .init(
                            weekday: weekday,
                            closedDayCount: 4,
                            highlightedAverageCents: 11000,
                            nonHighlightedAverageCents: CentsString(weekdayAverages[weekday] - 11000),
                            averageCents: CentsString(weekdayAverages[weekday]),
                        )
                    },
                ),
                days: days,
            )
        }

        static var trends: FinanceAnalyticsTrends {
            let asOf = today.adding(days: -1)
            func comparison(_ days: Int, _ value: TrendValue, _ change: Int) -> FinanceTrendComparison {
                FinanceTrendComparison(
                    current: .init(dateFrom: asOf.adding(days: 1 - days), dateTo: asOf, closedDayCount: days, value: value),
                    previous: .init(dateFrom: asOf.adding(days: 1 - 2 * days), dateTo: asOf.adding(days: -days), closedDayCount: days),
                    changeTenthsPercent: change,
                    direction: change > 0 ? .up : .down,
                    status: .comparable,
                )
            }
            return FinanceAnalyticsTrends(
                asOf: asOf,
                revenue7: comparison(7, "109820", 34),
                revenue30: comparison(30, "105424", -18),
                records30: comparison(30, "12.4", 42),
                income30: comparison(30, "987025", 26),
            )
        }

        // MARK: - Monthly

        static func summary(_ query: FinanceQuery) -> FinanceSummaryResponse {
            let from = query.dateFrom ?? today.startOfMonth
            let scale = from.monthKey == today.monthKey ? 100 : from.month % 2 == 0 ? 92 : 87
            func scaled(_ cents: Cents) -> Cents { cents * scale / 100 }
            return FinanceSummaryResponse(
                filters: .init(dateFrom: from, dateTo: query.dateTo ?? today),
                serviceAverages: .init(dailyVisits: 8.06, durationMinutes: 74.9, unitPriceCents: 8875, incomePerOrderCents: 3173),
                totals: .init(
                    totals: FinanceTotals(
                        recordCount: 145 * scale / 100,
                        incompleteRecordCount: from.monthKey == today.monthKey ? 1 : 0,
                        discountTotalCents: scaled(18000),
                        totalTipCents: scaled(244_800),
                        giftCardSalesAmountCents: scaled(180_000),
                        giftCardRedemptionCents: scaled(198_000),
                        storeIncomeCents: scaled(485_600),
                        totalLargeFeeWageCents: scaled(782_400),
                        employeeIncomeCents: scaled(1_027_200),
                    ),
                    totalTurnoverCents: scaled(1_268_000),
                    averageRevenueCents: 70000,
                    averageRevenueDayCount: 17,
                    creditCardFeeCents: scaled(25470),
                    totalIncomeCents: scaled(460_130),
                ),
                employees: [
                    employee("Mei Lin", records: 58, fees: (520_000, 12000), pay: (319_200, 82200)),
                    employee("Anna Chen", records: 52, fees: (486_000, 8000), pay: (296_400, 141_000), mixed: true),
                    employee("Grace Wu", records: 35, fees: (290_000, 0), pay: (174_000, 9600)),
                ],
            )
        }

        static func employee(
            _ name: String,
            records: Int,
            fees: (base: Cents, addons: Cents),
            pay: (wage: Cents, tips: Cents),
            mixed: Bool = false,
        ) -> FinanceSummaryResponse.Employee {
            FinanceSummaryResponse.Employee(
                totals: FinanceTotals(
                    recordCount: records,
                    mainServiceAmountCents: fees.base,
                    addonTotalCents: fees.addons,
                    grossFeeBaseCents: fees.base + fees.addons,
                    totalTipCents: pay.tips,
                    totalLargeFeeWageCents: pay.wage,
                    employeeIncomeCents: pay.wage + pay.tips,
                ),
                membershipId: "preview-\(name)",
                displayName: name,
                role: .employee,
                defaultCommissionBps: 6000,
                hasDifferentItemCommission: mixed,
            )
        }

        // MARK: - Gift cards

        static var ledger: GiftCardLedgerResponse {
            let mei = GiftCardSale.Operator(id: "preview-mei", displayName: "Mei Lin", role: .employee, status: "ACTIVE")
            func sale(_ serial: String, face: Cents, discount: Cents = 0, cash: Cents, card: Cents, online: Bool = false) -> GiftCardSale {
                GiftCardSale(
                    isOnline: online,
                    id: "preview-sale-\(serial)",
                    businessDate: today.adding(days: -Int(serial.count)),
                    serialNumber: serial,
                    faceValueCents: face,
                    discountThresholdCents: 0,
                    discountRateBps: discount > 0 ? 900 : 0,
                    discountCents: discount,
                    cashCents: cash,
                    cardCents: card,
                    amountCents: cash + card,
                    operatorMembershipId: mei.id,
                    operator: mei,
                    version: 1,
                    createdAt: now,
                    updatedAt: now,
                )
            }
            let use = GiftCardUsageRecord(
                id: "preview-use-1",
                businessDate: today,
                usedAt: now,
                storeTimezoneSnapshot: "America/New_York",
                employee: .init(id: "preview-anna", displayName: "Anna Chen"),
                serviceCents: 11000,
                tipCents: 2000,
                amountCents: 13000,
            )
            return GiftCardLedgerResponse(
                onlineAccounts: [OnlineGiftCardAccount(
                    username: "lily.w",
                    sales: [sale("lily.w", face: 5000, cash: 0, card: 5000, online: true)],
                )],
                nextSerialNumber: "1043",
                sales: [
                    GiftCardLedgerSale(sale: sale("1042", face: 10000, cash: 0, card: 10000), usageRecords: [use]),
                    GiftCardLedgerSale(sale: sale("999", face: 20000, discount: 1800, cash: 18200, card: 0)),
                ],
                legacyUsages: [.init(serialNumber: "0815", usageRecords: [use])],
            )
        }
    }
#endif
