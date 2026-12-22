import Foundation
import MNCore
import MNModels

public extension SampleData {
    /// Mei: Combo and 大身体 90 by card, 足疗 in cash, and a 大身体 60 still waiting for payment.
    static let meiRecords: [WorkRecord] = [
        record(1, ID.mei, .combo, start: utc(17, 5), customer: .returning, paid: Paid(card: 11000, cardTip: 2500)),
        record(2, ID.mei, .body90, start: utc(18, 50), customer: .new, paid: Paid(card: 12000, cashTip: 2000)),
        record(3, ID.mei, .foot, start: utc(20, 40), paid: Paid(cash: 5000, cashTip: 1000)),
        record(4, ID.mei, .body60, start: utc(22, 0), customer: .returning),
    ]

    /// Anna: a card 大身体 60, a Combo paid with gift card #1038, and a highlighted 大身体 90 with the $10 regular discount.
    static let annaRecords: [WorkRecord] = [
        record(5, ID.anna, .body60, start: utc(16, 30), customer: .returning, paid: Paid(card: 8000, cardTip: 1500)),
        record(6, ID.anna, .combo, start: utc(18, 0), customer: .new, paid: Paid(gift: 11000, cashTip: 2000)),
        record(
            7,
            ID.anna,
            .body90,
            start: utc(20, 0),
            customer: .returning,
            discount: 1000,
            highlighted: true,
            paid: Paid(card: 11000, cardTip: 2200),
        ),
    ]

    /// Grace: 足疗 in cash, a placeholder slot and a card 大身体 60.
    static let graceRecords: [WorkRecord] = [
        record(8, ID.grace, .foot, start: utc(17, 15), paid: Paid(cash: 5000, cashTip: 800)),
        placeholder(9, ID.grace, start: utc(19, 0)),
        record(10, ID.grace, .body60, start: utc(21, 10), customer: .new, paid: Paid(card: 8000, cardTip: 1600)),
    ]

    /// All ten records of the day, Mei's first.
    static var records: [WorkRecord] { meiRecords + annaRecords + graceRecords }

    /// Gift card #1042 sold for $100 by card at 14:40.
    static let giftCardSale = GiftCardSale(
        isOnline: false,
        id: ID.giftCardSale,
        businessDate: businessDate,
        serialNumber: "1042",
        faceValueCents: 10000,
        discountThresholdCents: 0,
        discountRateBps: 0,
        discountCents: 0,
        cashCents: 0,
        cardCents: 10000,
        amountCents: 10000,
        operatorMembershipId: ID.owner,
        operator: .init(id: ID.owner, displayName: "Helen", role: .owner, status: "ACTIVE"),
        version: 1,
        createdAt: utc(19, 40),
        updatedAt: utc(19, 40),
    )

    /// Two walk-ins who left at 15:15 without being served.
    static let lostCustomers = [
        LostCustomer(
            id: "78000000-0000-4000-8000-000000000001",
            storeId: ID.store,
            businessDate: businessDate,
            occurredTime: "15:15",
            customerCount: 2,
            isWalkIn: true,
            version: 1,
        ),
    ]
}

/// A catalog price option as recorded on a work record (wage = price × 60%, on the pre-discount price).
private struct Service {
    let name: String
    let minutes: Int
    let cents: Cents
    let wageCents: Cents
    let itemId: String
    let optionId: String

    static let body60 = Service(name: "大身体", minutes: 60, cents: 8000, wageCents: 4800, item: 1, option: 1)
    static let body90 = Service(name: "大身体", minutes: 90, cents: 12000, wageCents: 7200, item: 1, option: 2)
    static let combo = Service(name: "Combo", minutes: 90, cents: 11000, wageCents: 6600, item: 2, option: 4)
    static let foot = Service(name: "足疗", minutes: 60, cents: 5000, wageCents: 3000, item: 3, option: 5)

    init(name: String, minutes: Int, cents: Cents, wageCents: Cents, item: Int, option: Int) {
        self.name = name
        self.minutes = minutes
        self.cents = cents
        self.wageCents = wageCents
        itemId = String(format: "76000000-0000-4000-8000-%012d", item)
        optionId = String(format: "75000000-0000-4000-8000-%012d", option)
    }
}

/// A confirmed payment; gift card payments use card #1038.
private struct Paid {
    var cash: Cents = 0
    var card: Cents = 0
    var gift: Cents = 0
    var cashTip: Cents = 0
    var cardTip: Cents = 0

    var collected: Cents { cash + card + gift }
    var tips: Cents { cashTip + cardTip }

    var payment: WorkRecord.Payment {
        WorkRecord.Payment(
            cashServiceCents: cash,
            cardServiceCents: card,
            giftCardSerialNumber: gift > 0 ? "1038" : nil,
            giftCardIsOnline: false,
            giftCardServiceCents: gift,
            cashTipCents: cashTip,
            cardTipCents: cardTip,
            giftCardTipCents: 0,
        )
    }
}

private extension SampleData {
    static func record(
        _ number: Int,
        _ employee: String,
        _ service: Service,
        start: Date,
        customer: WorkRecordCustomerType? = nil,
        discount: Cents = 0,
        highlighted: Bool = false,
        paid: Paid? = nil,
    ) -> WorkRecord {
        let discounted = service.cents - discount
        return WorkRecord(
            customerType: customer,
            id: ID.record(number),
            employeeMembershipId: employee,
            businessDate: businessDate,
            storeTimezoneSnapshot: timezone,
            businessCutoffSnapshot: "22:00",
            startAt: start,
            endAt: start.addingTimeInterval(TimeInterval(service.minutes * 60)),
            actualDurationMinutes: service.minutes,
            status: paid == nil ? .pendingPayment : .confirmed,
            mainServiceAmountCents: service.cents,
            addonTotalCents: 0,
            grossFeeBaseCents: service.cents,
            discountTotalCents: discount,
            discountedFeePerformanceCents: discounted,
            cashServiceCents: paid?.cash,
            cardServiceCents: paid?.card,
            giftCardSerialNumber: paid?.payment.giftCardSerialNumber,
            giftCardIsOnline: false,
            giftCardServiceCents: paid?.gift,
            cashTipCents: paid?.cashTip,
            cardTipCents: paid?.cardTip,
            giftCardTipCents: paid.map { _ in 0 },
            totalTipCents: paid?.tips,
            actualServiceCollectedCents: paid?.collected,
            customerTotalPaidCents: paid.map { $0.collected + $0.tips },
            paymentDifferenceCents: paid.map { $0.collected - discounted },
            mainServiceWageCents: service.wageCents,
            addonWageCents: 0,
            totalLargeFeeWageCents: service.wageCents,
            employeeTotalIncomeCents: paid.map { service.wageCents + $0.tips },
            tipSettledManualFlag: false,
            largeFeeSettledManualFlag: false,
            automaticDiscountSuppressed: false,
            isHighlighted: highlighted,
            isDispatchExcluded: false,
            note: "",
            version: paid == nil ? 1 : 2,
            serviceSnapshot: ServiceSnapshot(
                sourceServiceItemId: service.itemId,
                sourceServicePriceOptionId: service.optionId,
                catalogPriceCents: service.cents,
                isCustom: false,
                name: service.name,
                shortName: service.name,
                amountCents: service.cents,
                durationMinutes: service.minutes,
                commissionBps: 6000,
                commissionSource: "employee_default",
                wageCents: service.wageCents,
            ),
            discountSnapshots: discount == 0 ? [] : [
                DiscountSnapshot(
                    id: String(format: "71000000-0000-4000-8000-%012d", number),
                    sourceDiscountItemId: "77000000-0000-4000-8000-000000000002",
                    isCustom: false,
                    isAutomatic: false,
                    name: "熟客优惠",
                    amountCents: discount,
                    position: 0,
                ),
            ],
            payment: paid?.payment,
        )
    }

    static func placeholder(_ number: Int, _ employee: String, start: Date) -> WorkRecord {
        WorkRecord(
            id: ID.record(number),
            employeeMembershipId: employee,
            businessDate: businessDate,
            storeTimezoneSnapshot: timezone,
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
