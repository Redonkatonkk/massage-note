#if DEBUG
    import Foundation
    import MNCore
    import MNModels
    import MNSession
    import MNSharedUI
    import SwiftUI

    /// A made-up day for `#Preview` only (the mockup's Willow Massage, `docs/engineering/ios/mockups/ui.js`): Mei in
    /// service with a record waiting for payment, Anna with a highlighted record, Grace with a placeholder. Nothing
    /// is read from a server.
    @MainActor
    enum BoardSamples {
        static let store = StoreSummary(
            id: "7a000000-0000-4000-8000-000000000001",
            storeCode: "418203",
            name: "Willow Massage",
            timezone: "America/New_York",
            businessCutoffLocal: "22:00",
            status: "ACTIVE",
        )
        static let mei = "7b000000-0000-4000-8000-000000000002"
        static let anna = "7b000000-0000-4000-8000-000000000003"
        static let grace = "7b000000-0000-4000-8000-000000000004"

        static func membership(_ role: StoreRole) -> MembershipSummary {
            role.canManage
                ? MembershipSummary(
                    id: "7b000000-0000-4000-8000-000000000001",
                    role: role,
                    displayName: "Helen",
                    isServiceProvider: false,
                    store: store,
                )
                : MembershipSummary(id: mei, role: role, displayName: "Mei Lin", isServiceProvider: true, store: store)
        }

        /// A board model showing the sample day as today, for `role`.
        static func model(_ role: StoreRole, saving: Bool = false) -> BoardModel {
            let membership = membership(role)
            let context = StoreContext(membership: membership, memberships: [membership])
            let model = BoardModel(context: context, toasts: ToastCenter())
            let board = board(date: context.currentDay.businessDate, now: .now, zone: context.timeZone)
            model.apply(BoardRead(board: board, revision: nil, weeklyDispatchSettled: true), date: board.businessDate)
            if saving, let row = board.rows.first {
                model.saving = [SavingRecord(
                    id: "saving",
                    membershipID: row.membershipId,
                    businessDate: board.businessDate,
                    summary: RecordSummary(serviceName: "足疗", start: .now, feeCents: 5000, status: .pending), // i18n-ignore
                    isDispatchExcluded: false,
                )]
            }
            return model
        }

        /// What a sample record sold.
        struct Sale {
            var service: String
            var minutes: Int
            var cents: Cents
            var cash: Cents?
            var card: Cents?
            var tip: Cents?
            var highlighted = false
        }

        /// The sample day: its date and the store's zone.
        struct Day {
            var date: BusinessDate
            var zone: TimeZone
        }

        static let body = "大身体" // i18n-ignore
        static let foot = "足疗" // i18n-ignore

        static func board(date: BusinessDate, now: Date, zone: TimeZone) -> BoardResponse {
            let hour: TimeInterval = 3600
            let day = Day(date: date, zone: zone)
            let combo = Sale(service: "Combo", minutes: 90, cents: 11000, card: 11000, tip: 2500)
            let rows = [
                row(1, mei, "Mei Lin", clockIn: now - 6 * hour, records: [
                    record(1, mei, combo, start: now - 5 * hour, day: day),
                    record(2, mei, Sale(service: body, minutes: 90, cents: 12000, cash: 12000, tip: 2000), start: now - 3 * hour, day: day),
                    record(3, mei, Sale(service: body, minutes: 60, cents: 8000), start: now - 0.5 * hour, day: day),
                ]),
                row(2, anna, "Anna Chen", clockIn: now - 7 * hour, records: [
                    record(4, anna, Sale(service: foot, minutes: 60, cents: 5000, card: 5000, tip: 1000), start: now - 4 * hour, day: day),
                    record(
                        5,
                        anna,
                        Sale(service: "Combo", minutes: 90, cents: 11000, card: 11000, tip: 2200, highlighted: true),
                        start: now - 2 * hour,
                        day: day,
                    ),
                ]),
                row(3, grace, "Grace Wu", clockIn: now - 5 * hour, records: [
                    placeholder(6, grace, start: now - 1 * hour, day: day),
                ]),
            ]
            return BoardResponse(
                id: "7d000000-0000-4000-8000-000000000001",
                storeId: store.id,
                businessDate: date,
                version: 3,
                isClosed: false,
                rows: rows,
                nextGiftCardSerialNumber: "1043",
                statistics: BoardResponse.Statistics(
                    totals: statistics(records: 5, fee: 47000, tips: 9700),
                    revenueCents: 47000,
                    totalIncomeCents: 18800,
                ),
                ranking: BoardResponse.Ranking(enabled: true, rankedAt: now - 8 * hour),
            )
        }

        private static func row(_ position: Int, _ id: String, _ name: String, clockIn: Date, records: [WorkRecord]) -> BoardRow {
            let real = records.filter { $0.status != .placeholder }
            return BoardRow(
                id: "7e000000-0000-4000-8000-00000000000\(position)",
                membershipId: id,
                position: BoardPosition(String(position)),
                isHidden: false,
                version: 1,
                membership: BoardRow.Membership(id: id, displayName: name, role: .employee, isServiceProvider: true, status: "ACTIVE"),
                shifts: [Shift(id: "6e000000-0000-4000-8000-00000000000\(position)", membershipId: id, clockInAt: clockIn, version: 1)],
                workRecords: records,
                statistics: statistics(
                    records: real.count,
                    fee: real.reduce(0) { $0 + $1.grossFeeBaseCents },
                    tips: real.reduce(0) { $0 + ($1.totalTipCents ?? 0) },
                ),
            )
        }

        private static func statistics(records: Int, fee: Cents, tips: Cents) -> BoardStatistics {
            BoardStatistics(
                recordCount: records,
                grossFeeBaseCents: fee,
                discountTotalCents: 0,
                discountedFeePerformanceCents: fee,
                totalTipCents: tips,
                totalLargeFeeWageCents: fee * 6 / 10,
                employeeIncomeCents: fee * 6 / 10 + tips,
                giftCardSaleCount: 0,
                giftCardCashCents: 0,
                giftCardCardCents: 0,
                giftCardSalesAmountCents: 0,
                giftCardRedemptionCents: 0,
                storeIncomeCents: fee * 4 / 10,
            )
        }

        private static func record(_ number: Int, _ employee: String, _ sale: Sale, start: Date, day: Day) -> WorkRecord {
            let (cents, minutes, cash, card, tip) = (sale.cents, sale.minutes, sale.cash, sale.card, sale.tip)
            let paid = cash != nil || card != nil
            return WorkRecord(
                id: "7f000000-0000-4000-8000-00000000000\(number)",
                employeeMembershipId: employee,
                businessDate: day.date,
                storeTimezoneSnapshot: day.zone.identifier,
                businessCutoffSnapshot: "22:00",
                startAt: start,
                endAt: start + TimeInterval(minutes * 60),
                actualDurationMinutes: minutes,
                status: paid ? .confirmed : .pendingPayment,
                mainServiceAmountCents: cents,
                addonTotalCents: 0,
                grossFeeBaseCents: cents,
                discountTotalCents: 0,
                discountedFeePerformanceCents: cents,
                cashServiceCents: cash,
                cardServiceCents: card,
                cashTipCents: paid ? 0 : nil,
                cardTipCents: tip,
                totalTipCents: tip,
                paymentDifferenceCents: paid ? 0 : nil,
                mainServiceWageCents: cents * 6 / 10,
                addonWageCents: 0,
                totalLargeFeeWageCents: cents * 6 / 10,
                employeeTotalIncomeCents: cents * 6 / 10 + (tip ?? 0),
                tipSettledManualFlag: false,
                largeFeeSettledManualFlag: false,
                automaticDiscountSuppressed: false,
                isHighlighted: sale.highlighted,
                isDispatchExcluded: false,
                note: "",
                version: 1,
                serviceSnapshot: ServiceSnapshot(
                    isCustom: false,
                    name: sale.service,
                    shortName: sale.service,
                    amountCents: cents,
                    durationMinutes: minutes,
                    commissionBps: 6000,
                    commissionSource: "employee_default",
                    wageCents: cents * 6 / 10,
                ),
            )
        }

        private static func placeholder(_ number: Int, _ employee: String, start: Date, day: Day) -> WorkRecord {
            WorkRecord(
                id: "7f000000-0000-4000-8000-00000000000\(number)",
                employeeMembershipId: employee,
                businessDate: day.date,
                storeTimezoneSnapshot: day.zone.identifier,
                businessCutoffSnapshot: "22:00",
                startAt: start,
                status: .placeholder,
                mainServiceAmountCents: 0,
                addonTotalCents: 0,
                grossFeeBaseCents: 0,
                discountTotalCents: 0,
                discountedFeePerformanceCents: 0,
                mainServiceWageCents: 0,
                addonWageCents: 0,
                totalLargeFeeWageCents: 0,
                tipSettledManualFlag: false,
                largeFeeSettledManualFlag: false,
                automaticDiscountSuppressed: false,
                isHighlighted: false,
                isDispatchExcluded: false,
                note: "",
                version: 1,
            )
        }
    }

    /// The page without the stack, for previews.
    private struct BoardPagePreview: View {
        let model: BoardModel
        @Namespace private var zoom

        var body: some View {
            BoardPage(model: model, zoom: zoom)
                .environment(model.context)
                .environment(model.toasts)
        }
    }

    #Preview("Board, owner") {
        BoardPagePreview(model: BoardSamples.model(.owner, saving: true))
    }

    #Preview("Board, employee") {
        BoardPagePreview(model: BoardSamples.model(.employee))
    }

    #Preview("Board, owner, accessibility size") {
        BoardPagePreview(model: BoardSamples.model(.owner))
            .dynamicTypeSize(.accessibility2)
    }

    #Preview("Quick record") {
        let board = BoardSamples.model(.owner)
        Color.clear.sheet(isPresented: .constant(true)) {
            QuickRecordView(model: QuickRecordModel(
                employeeMembershipID: BoardSamples.mei,
                employeeName: "Mei Lin",
                businessDate: board.today,
                timeZone: board.context.timeZone,
                catalog: CatalogResponse(serviceItems: [
                    ServiceItem(
                        id: "76000000-0000-4000-8000-000000000001",
                        position: 0,
                        fullName: BoardSamples.body,
                        shortName: BoardSamples.body,
                        priceOptions: [
                            ServicePriceOption(id: "o1", durationMinutes: 60, priceCents: 8000, position: 0),
                            ServicePriceOption(id: "o2", durationMinutes: 90, priceCents: 12000, position: 1),
                            ServicePriceOption(id: "o3", durationMinutes: 120, priceCents: 15000, position: 2),
                        ],
                        isEnabled: true,
                        version: 1,
                    ),
                ]),
                startTime: ClockTime(hour: 17, minute: 0) ?? StoreTime.now(in: .gmt),
                key: IdempotencyKey(),
            ))
            .presentationDetents([.medium, .large])
        }
    }
#endif
