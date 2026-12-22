#if DEBUG
    import Dependencies
    import Foundation
    import MNAPI
    import MNCore
    import MNDesignSystem
    import MNModels
    import MNSession
    import MNSharedUI
    import SwiftUI

    /// The mockup's store and day (`docs/engineering/ios/mockups/ui.js`) for `#Preview` only: gift card #1042 sold by
    /// card, an online sale with a discount, two walk-ins at 3:15 PM. Made-up ids; nothing is read from a server.
    enum SalesSamples {
        static let date = BusinessDate(year: 2026, month: 12, day: 18)
        static let membership = MembershipSummary(
            id: "7b000000-0000-4000-8000-000000000001",
            role: .owner,
            displayName: "Helen",
            isServiceProvider: false,
            store: StoreSummary(
                id: "7a000000-0000-4000-8000-000000000001",
                storeCode: "418203",
                name: "Willow Massage",
                timezone: "America/New_York",
                businessCutoffLocal: "22:00",
                status: "ACTIVE",
            ),
        )

        static let helen = GiftCardSale.Operator(id: membership.id, displayName: "Helen", role: .owner, status: "ACTIVE")

        /// 2:40 PM in New York on the sample day.
        static let saleTime = Date(timeIntervalSince1970: 1_797_622_800)

        static let cardSale = GiftCardSale(
            isOnline: false, id: "79000000-0000-4000-8000-000000000001", businessDate: date, serialNumber: "1042",
            faceValueCents: 10000, discountThresholdCents: 0, discountRateBps: 0, discountCents: 0, cashCents: 0,
            cardCents: 10000, amountCents: 10000, operatorMembershipId: membership.id, operator: helen, version: 1,
            createdAt: saleTime, updatedAt: saleTime,
        )

        static let onlineSale = GiftCardSale(
            isOnline: true, id: "79000000-0000-4000-8000-000000000002", businessDate: date, serialNumber: "lily.chen",
            faceValueCents: 20000, discountThresholdCents: 20000, discountRateBps: 500, discountCents: 1000,
            cashCents: 5000, cardCents: 14000, amountCents: 19000, operatorMembershipId: membership.id, operator: helen,
            version: 2, createdAt: saleTime + 3600, updatedAt: saleTime + 3600,
        )

        static let lostCustomers = [
            LostCustomer(
                id: "78000000-0000-4000-8000-000000000001", storeId: membership.store.id, businessDate: date,
                occurredTime: "15:15", customerCount: 2, isWalkIn: true, version: 1,
            ),
            LostCustomer(
                id: "78000000-0000-4000-8000-000000000002", storeId: membership.store.id, businessDate: date,
                occurredTime: "17:40", note: "等待时间太长", customerCount: 1, version: 1, // i18n-ignore
            ),
        ]

        static func board(sales: [GiftCardSale] = [cardSale, onlineSale], isClosed: Bool = false) -> BoardResponse {
            let totals = BoardStatistics(
                recordCount: 0, grossFeeBaseCents: 0, discountTotalCents: 0, discountedFeePerformanceCents: 0,
                totalTipCents: 0, totalLargeFeeWageCents: 0, employeeIncomeCents: 0, giftCardSaleCount: sales.count,
                giftCardCashCents: 5000, giftCardCardCents: 24000, giftCardSalesAmountCents: 29000,
                giftCardRedemptionCents: 0, storeIncomeCents: 29000,
            )
            return BoardResponse(
                storeId: membership.store.id,
                businessDate: date,
                version: 3,
                isClosed: isClosed,
                giftCardSales: sales,
                nextGiftCardSerialNumber: "1043",
                statistics: BoardResponse.Statistics(totals: totals, revenueCents: 29000, totalIncomeCents: 29000),
                ranking: BoardResponse.Ranking(enabled: true),
            )
        }

        /// The panels as the board shows them, with the lost customers read answered at once.
        static func panels(isClosed: Bool = false) -> some View {
            let toasts = ToastCenter()
            let records = lostCustomers
            let (context, giftCards, lost) = withDependencies {
                $0.date = .constant(saleTime + 4 * 3600)
                $0.uuid = .incrementing
                $0.salesClient.lostCustomers = { _, _ in records }
            } operation: {
                let context = StoreContext(membership: membership, memberships: [membership])
                return (
                    context,
                    GiftCardSalesModel(context: context, toasts: toasts) {},
                    LostCustomersModel(context: context, toasts: toasts, businessDate: date, isDayClosed: isClosed),
                )
            }
            return ScrollView {
                VStack(spacing: MNSpace.panel) {
                    GiftCardSalesPanelView(board: board(isClosed: isClosed), model: giftCards)
                    LostCustomersPanelView(model: lost, isDayClosed: isClosed)
                }
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .environment(context)
            .environment(toasts)
            .environment(\.timeZone, context.timeZone)
            .toastHost(toasts)
        }

        /// The sale form for a new sale with a 5% discount from $200, or for `sale`.
        static func saleForm(_ sale: GiftCardSale? = nil) -> some View {
            let model = GiftCardSaleFormModel(
                storeID: membership.store.id,
                mode: sale.map { .edit($0) } ?? .create(businessDate: date, suggestedSerialNumber: "1043"),
                operators: [GiftCardOperator(id: membership.id, name: "Helen"), GiftCardOperator(id: "mei", name: "Mei Lin")],
                operatorID: sale?.operatorMembershipId ?? membership.id,
                rule: sale.map(GiftCardDiscountRule.init(snapshotOf:)) ?? GiftCardDiscountRule(thresholdCents: 20000, rateBps: 500),
                key: IdempotencyKey(),
                toasts: ToastCenter(),
                onSaved: {},
                onStale: {},
                onClose: {},
            )
            return GiftCardSaleFormView(model: model)
        }

        static func lostCustomerForm(_ record: LostCustomer? = nil) -> some View {
            let model = LostCustomerFormModel(
                storeID: membership.store.id,
                mode: record.map { .edit($0) } ?? .create(date),
                now: StoreTime.now(in: TimeZone(identifier: "America/New_York") ?? .gmt, at: saleTime + 3 * 3600),
                key: IdempotencyKey(),
                toasts: ToastCenter(),
                onSaved: {},
                onStale: {},
                onConflict: {},
                onClose: {},
            )
            return LostCustomerFormView(model: model)
        }
    }

    #Preview("Sales panels") {
        SalesSamples.panels()
    }

    #Preview("Sales panels, closed day") {
        SalesSamples.panels(isClosed: true)
    }

    #Preview("Gift card sale, new") {
        SalesSamples.saleForm()
    }

    #Preview("Gift card sale, edit") {
        SalesSamples.saleForm(SalesSamples.onlineSale)
    }

    #Preview("Lost customer, new") {
        SalesSamples.lostCustomerForm()
    }

    #Preview("Lost customer, edit") {
        SalesSamples.lostCustomerForm(SalesSamples.lostCustomers[1])
    }
#endif
