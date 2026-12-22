@testable import FeatureSales
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// The payable preview of `apps/web/app/gift-card-sales.tsx:78-96` and `giftCardActualDiscount` of
/// `apps/web/lib/gift-card.test.ts`.
struct GiftCardPricingTests {
    private let fivePercentFrom200 = GiftCardDiscountRule(thresholdCents: 20000, rateBps: 500)

    @Test func `settings that are off give no discount`() {
        var details = StoreDetails.withGiftCardDiscount(threshold: 20000, bps: 500)
        details.giftCardAutoDiscountEnabled = false
        let rule = GiftCardDiscountRule(settings: details)
        #expect(rule == .none)
        #expect(rule.discountCents(faceValueCents: 50000) == 0)
        #expect(rule.payableCents(faceValueCents: 50000) == 50000)
        #expect(GiftCardDiscountRule(settings: nil) == .none)
    }

    @Test func `settings that are on give their threshold and rate`() {
        let rule = GiftCardDiscountRule(settings: .withGiftCardDiscount(threshold: 20000, bps: 500))
        #expect(rule == fivePercentFrom200)
        #expect(rule.rateText == "5.00")
    }

    @Test func `the discount starts at the threshold`() {
        #expect(fivePercentFrom200.discountCents(faceValueCents: 19999) == 0)
        #expect(fivePercentFrom200.payableCents(faceValueCents: 19999) == 19999)
        #expect(fivePercentFrom200.discountCents(faceValueCents: 20000) == 1000)
        #expect(fivePercentFrom200.payableCents(faceValueCents: 20000) == 19000)
        #expect(fivePercentFrom200.payableCents(faceValueCents: 50000) == 47500)
    }

    @Test func `a zero threshold or rate gives no discount`() {
        #expect(GiftCardDiscountRule(thresholdCents: 0, rateBps: 500).discountCents(faceValueCents: 50000) == 0)
        #expect(GiftCardDiscountRule(thresholdCents: 100, rateBps: 0).discountCents(faceValueCents: 50000) == 0)
    }

    @Test func `the discount rounds half up to the cent`() {
        let half = GiftCardDiscountRule(thresholdCents: 1, rateBps: 5000)
        #expect(half.discountCents(faceValueCents: 30) == 15)
        #expect(half.discountCents(faceValueCents: 31) == 16)
        // 12345 × 2.5% = 308.625
        #expect(GiftCardDiscountRule(thresholdCents: 1, rateBps: 250).discountCents(faceValueCents: 12345) == 309)
        // 12341 × 2.5% = 308.525, 12339 × 2.5% = 308.475
        #expect(GiftCardDiscountRule(thresholdCents: 1, rateBps: 250).discountCents(faceValueCents: 12341) == 309)
        #expect(GiftCardDiscountRule(thresholdCents: 1, rateBps: 250).discountCents(faceValueCents: 12339) == 308)
    }

    @Test func `the largest amounts do not overflow`() {
        #expect(GiftCardDiscountRule.share(of: Money.maxSafeCents, bps: 10000) == Money.maxSafeCents)
        #expect(GiftCardDiscountRule.share(of: Money.maxSafeCents, bps: 5000) == (Money.maxSafeCents + 1) / 2)
    }

    @Test func `no face value has no payable amount`() {
        #expect(fivePercentFrom200.discountCents(faceValueCents: nil) == 0)
        #expect(fivePercentFrom200.payableCents(faceValueCents: nil) == nil)
    }

    @Test func `an existing sale keeps its saved rule`() {
        let sale = GiftCardSale.sample(face: 20000, cash: 0, card: 19000, threshold: 20000, rateBps: 500)
        #expect(GiftCardDiscountRule(snapshotOf: sale) == fivePercentFrom200)
        #expect(GiftCardDiscountRule(snapshotOf: SampleData.giftCardSale) == .none)
    }

    @Test func `cash plus card counts blanks as zero and refuses overflow`() {
        #expect(giftCardPaymentTotal(cashCents: nil, cardCents: nil) == 0)
        #expect(giftCardPaymentTotal(cashCents: 5000, cardCents: nil) == 5000)
        #expect(giftCardPaymentTotal(cashCents: 5000, cardCents: 14000) == 19000)
        #expect(giftCardPaymentTotal(cashCents: Money.maxSafeCents, cardCents: 1) == nil)
        #expect(giftCardPaymentTotal(cashCents: .max, cardCents: .max) == nil)
    }

    @Test func `the rate is written with two decimals`() {
        #expect(GiftCardDiscountRule(thresholdCents: 1, rateBps: 1250).rateText == "12.50")
        #expect(GiftCardDiscountRule(thresholdCents: 1, rateBps: 5).rateText == "0.05")
        #expect(GiftCardDiscountRule(thresholdCents: 1, rateBps: 10000).rateText == "100.00")
    }

    @Test func `the actual discount follows the amount received`() {
        #expect(GiftCardActualDiscount(faceValueCents: 10000, receivedCents: 8500) == .discount(percent: "15", cents: 1500))
        #expect(GiftCardActualDiscount(faceValueCents: 15000, receivedCents: 12500) == .discount(percent: "16.67", cents: 2500))
        #expect(GiftCardActualDiscount(faceValueCents: 800, receivedCents: 700) == .discount(percent: "12.5", cents: 100))
        #expect(GiftCardActualDiscount(faceValueCents: 300, receivedCents: 100) == .discount(percent: "66.67", cents: 200))
        #expect(GiftCardActualDiscount(faceValueCents: 200_000, receivedCents: 199_999) == .discount(percent: "0", cents: 1))
        #expect(GiftCardActualDiscount(faceValueCents: Money.maxSafeCents, receivedCents: 1) ==
            .discount(percent: "100", cents: Money.maxSafeCents - 1))
    }

    @Test func `no discount when the full face value or more was received`() {
        #expect(GiftCardActualDiscount(faceValueCents: 10000, receivedCents: 10000) == .none)
        #expect(GiftCardActualDiscount(faceValueCents: 10000, receivedCents: 11000) == .none)
        #expect(GiftCardActualDiscount(faceValueCents: 0, receivedCents: 0) == .none)
        #expect(GiftCardActualDiscount.none.text() == tr("无折扣"))
    }

    @Test func `the actual discount text matches the web`() {
        let discount = GiftCardActualDiscount(faceValueCents: 10000, receivedCents: 8500)
        #expect(discount.text() == tr("折扣 %@%% · -%@", "15", Money.usd(1500)))
        #expect(discount.text(precise: true) == tr("折扣 %@%% · -%@", "15", Money.usdPrecise(1500)))
    }
}

struct SalesAccessTests {
    private let today = SampleData.businessDate
    private var yesterday: BusinessDate { BusinessDate(year: 2026, month: 12, day: 17) }
    private var tomorrow: BusinessDate { BusinessDate(year: 2026, month: 12, day: 19) }

    @Test func `owners see and change any open day`() {
        for date in [yesterday, today] {
            let gift = SalesAccess.giftCardSales(canManage: true, viewDate: date, today: today, isClosed: false)
            let lost = SalesAccess.lostCustomers(canManage: true, viewDate: date, today: today, isClosed: false)
            #expect(gift == SalesAccess(isVisible: true, canEdit: true))
            #expect(lost == SalesAccess(isVisible: true, canEdit: true))
        }
    }

    @Test func `a closed day is read-only`() {
        #expect(SalesAccess.giftCardSales(canManage: true, viewDate: today, today: today, isClosed: true)
            == SalesAccess(isVisible: true, canEdit: false))
        #expect(SalesAccess.lostCustomers(canManage: false, viewDate: today, today: today, isClosed: true)
            == SalesAccess(isVisible: true, canEdit: false))
    }

    @Test func `employees only see the current day`() {
        #expect(SalesAccess.giftCardSales(canManage: false, viewDate: today, today: today, isClosed: false)
            == SalesAccess(isVisible: true, canEdit: true))
        #expect(SalesAccess.giftCardSales(canManage: false, viewDate: yesterday, today: today, isClosed: false)
            == SalesAccess(isVisible: false, canEdit: false))
        #expect(SalesAccess.lostCustomers(canManage: false, viewDate: yesterday, today: today, isClosed: false)
            == SalesAccess(isVisible: false, canEdit: false))
    }

    @Test func `lost customers cannot be written on a future day`() {
        #expect(SalesAccess.lostCustomers(canManage: true, viewDate: tomorrow, today: today, isClosed: false)
            == SalesAccess(isVisible: true, canEdit: false))
        #expect(SalesAccess.giftCardSales(canManage: true, viewDate: tomorrow, today: today, isClosed: false)
            == SalesAccess(isVisible: true, canEdit: true))
    }
}
