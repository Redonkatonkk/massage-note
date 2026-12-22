@testable import FeatureRecordEditor
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// The helpers of `apps/web/lib/record-editor-draft.ts` (which has no web tests; the cases follow its code) and
/// `apps/web/lib/service-price-option.ts`.
struct RecordDraftTests {

    // MARK: Durations

    @Test func `a service duration is a whole number of minutes from 1 to 720`() {
        #expect(serviceDurationValue("60") == 60)
        #expect(serviceDurationValue(" 90 ") == 90)
        #expect(serviceDurationValue("1") == 1)
        #expect(serviceDurationValue("720") == 720)
        for invalid in ["", "  ", "0", "721", "1.5", "-30", "abc"] {
            #expect(serviceDurationValue(invalid) == nil, "\(invalid)")
        }
    }

    @Test func `an add-on's extra minutes are 0 to 720, anything else counts as 0`() {
        func minutes(_ text: String) -> Int {
            addonDurationValue(AddonDraft(
                key: "a",
                sourceItemID: "x",
                name: "",
                shortName: "",
                amount: nil,
                durationMinutes: text,
                commissionPercent: "",
            ))
        }
        #expect(minutes("15") == 15)
        #expect(minutes("0") == 0)
        #expect(minutes("720") == 720)
        #expect(minutes("") == 0)
        #expect(minutes("721") == 0)
        #expect(minutes("-5") == 0)
        #expect(minutes("2.5") == 0)
    }

    @Test func `typed minutes keep only ASCII digits`() {
        #expect(digitsOnly("1 5") == "15")
        #expect(digitsOnly("１5a") == "5")
        #expect(digitsOnly("") == "")
    }

    // MARK: Commission percent

    @Test func `a commission percent with up to two decimals becomes basis points`() throws {
        #expect(try percentToBps("60", label: "提成") == 6000)
        #expect(try percentToBps(" 60 ", label: "提成") == 6000)
        #expect(try percentToBps("12.5", label: "提成") == 1250)
        #expect(try percentToBps("12.25", label: "提成") == 1225)
        #expect(try percentToBps("0", label: "提成") == 0)
        #expect(try percentToBps("100", label: "提成") == 10000)
        #expect(try percentToBps("100.00", label: "提成") == 10000)
        #expect(try percentToBps("7.", label: "提成") == 700)
    }

    @Test func `a commission that is not a number from 0 to 100 is refused with the field's name`() {
        for invalid in ["", "abc", "-1", "12.345", ".5", "1e2"] {
            #expect(throws: RecordFormError(tr("%@必须是 0 到 100 之间的数字", "提成")), "\(invalid)") {
                try percentToBps(invalid, label: "提成")
            }
        }
        for tooHigh in ["100.01", "101", "99999999999999999999999"] {
            #expect(throws: RecordFormError(tr("%@不能超过 100%%", "提成")), "\(tooHigh)") {
                try percentToBps(tooHigh, label: "提成")
            }
        }
    }

    @Test func `basis points show as a percent with two decimals`() {
        #expect(percentText(basisPoints: 6000) == "60.00")
        #expect(percentText(basisPoints: 1250) == "12.50")
        #expect(percentText(basisPoints: 1225) == "12.25")
        #expect(percentText(basisPoints: 5) == "0.05")
        #expect(percentText(basisPoints: 0) == "0.00")
    }

    // MARK: Catalog lines

    @Test func `a discount line shows dollars or a rate as the web does`() {
        #expect(discountText(amountCents: 1000, rateBps: nil) == "10")
        #expect(discountText(amountCents: 1050, rateBps: nil) == "10.5")
        #expect(discountText(amountCents: 0, rateBps: 1000) == "10%")
        #expect(discountText(amountCents: 0, rateBps: 1250) == "12.5%")
        #expect(discountText(amountCents: 0, rateBps: 1225) == "12.25%")
    }

    @Test func `catalog add-ons and discounts start a line with their own values`() {
        let addon = addonFromItem(SampleData.catalog.addonItems[0], key: "k1")
        #expect(addon == AddonDraft(
            key: "k1",
            sourceItemID: "77000000-0000-4000-8000-000000000001",
            name: "Hot stones",
            shortName: "热石",
            amount: 1500,
            durationMinutes: "15",
            commissionPercent: "",
        ))
        let discount = discountFromItem(SampleData.catalog.discountItems[0], key: "k2")
        #expect(discount == DiscountDraft(key: "k2", sourceItemID: "77000000-0000-4000-8000-000000000002", name: "熟客优惠", amount: "10"))
        #expect(!addon.isCustom)
        #expect(DiscountDraft(key: "k3", sourceItemID: customItemID, name: "", amount: "").isCustom)
    }

    @Test func `discount text is checked with parseDiscountInput's messages`() {
        #expect(discountProblem("10") == nil)
        #expect(discountProblem("10%") == nil)
        #expect(discountProblem(" 12.5 ％") == nil)
        #expect(discountProblem("abc") == tr("折扣请输入非负金额或 0–100% 的百分比，最多两位小数"))
        #expect(discountProblem("101%") == tr("折扣金额超出范围或百分比超过 100%"))
    }

    // MARK: Price options (service-price-option.ts)

    private func option(_ id: String, _ minutes: Int, _ cents: Cents) -> ServicePriceOption {
        ServicePriceOption(id: id, durationMinutes: minutes, priceCents: cents, position: 0)
    }

    @Test func `the default price option follows the current duration, then 60 minutes, then the first option`() {
        let options = [option("a", 90, 12000), option("b", 60, 8000), option("c", 120, 15000)]
        #expect(defaultServicePriceOption(options, currentDuration: 120)?.id == "c")
        #expect(defaultServicePriceOption(options, currentDuration: 45)?.id == "b")
        #expect(defaultServicePriceOption(options)?.id == "b")
        #expect(defaultServicePriceOption([option("a", 90, 12000), option("c", 120, 15000)])?.id == "a")
        #expect(defaultServicePriceOption([]) == nil)
    }

    @Test func `two prices at the chosen duration leave the option unchosen`() {
        let options = [option("a", 60, 8000), option("b", 60, 9000), option("c", 90, 12000)]
        #expect(defaultServicePriceOption(options) == nil)
        #expect(defaultServicePriceOption(options, currentDuration: 90)?.id == "c")
    }

    @Test func `the saved price choice is the saved option, a legacy match, or the saved price`() {
        let catalog = SampleData.catalog
        var service = EditorSamples.paidCombo.serviceSnapshot
        #expect(savedPriceChoice(for: service, catalog: catalog) == "75000000-0000-4000-8000-000000000004")

        service?.sourceServicePriceOptionId = nil
        #expect(savedPriceChoice(for: service, catalog: catalog) == "75000000-0000-4000-8000-000000000004")

        service?.amountCents = 9900
        #expect(savedPriceChoice(for: service, catalog: catalog) == PriceChoice.saved)

        service?.sourceServicePriceOptionId = "75000000-0000-4000-8000-000000000099"
        service?.amountCents = 11000
        #expect(savedPriceChoice(for: service, catalog: catalog) == PriceChoice.saved)

        service?.sourceServiceItemId = nil
        #expect(savedPriceChoice(for: service, catalog: catalog) == PriceChoice.none)
        #expect(savedPriceChoice(for: nil, catalog: catalog) == PriceChoice.none)
    }

    @Test func `only enabled, not deleted catalog items are offered`() {
        var catalog = SampleData.catalog
        catalog.serviceItems[1].isEnabled = false
        catalog.addonItems[0].deletedAt = EditorSamples.now
        #expect(catalog.activeServices.map(\.id) == [catalog.serviceItems[0].id, catalog.serviceItems[2].id])
        #expect(catalog.activeService(catalog.serviceItems[1].id) == nil)
        #expect(catalog.activeService(nil) == nil)
        #expect(catalog.activeAddons.isEmpty)
        #expect(catalog.activeDiscounts.count == 1)
    }
}
