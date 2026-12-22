@testable import FeatureRecordEditor
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// What the 折扣 section says about automatic discounts before the server has calculated them (`RecordFormModel`):
/// it never claims there is no discount while saving may add one, and `移除自动折扣` works before the first save.
/// The rules follow `calculateWorkRecordAutomaticDiscounts` in packages/domain/src/discount.ts.
@MainActor
struct RecordAutomaticDiscountTests {
    /// Tuesday of the sample week; `SampleData.businessDate` is its Friday.
    private let tuesday = BusinessDate(year: 2026, month: 12, day: 15)
    private let weekdayRule = EditorSamples.store(mondayThursdayAutoDiscountEnabled: true)

    // MARK: The weekday rule

    @Test(arguments: 14 ... 20)
    func `a new record from Monday to Thursday says that saving calculates the discount`(day: Int) throws {
        let date = BusinessDate(year: 2026, month: 12, day: day)
        let isCovered = date.weekdayIndex <= 3
        let model = try newRecord(on: date, store: weekdayRule).model
        #expect(model.mayGetAutomaticDiscount == isCovered)
        #expect(model.showsNoDiscountsNote == !isCovered)
    }

    @Test func `without the store rule or a service there is no discount to announce`() throws {
        let ruleOff = try newRecord(on: tuesday, store: EditorSamples.store()).model
        #expect(!ruleOff.mayGetAutomaticDiscount)
        #expect(ruleOff.showsNoDiscountsNote)

        let noService = try newRecord(on: tuesday, store: weekdayRule, serviceItemID: nil).model
        #expect(!noService.mayGetAutomaticDiscount)
        #expect(noService.showsNoDiscountsNote)
        noService.chooseService(.catalog(EditorSamples.combo.id))
        #expect(noService.mayGetAutomaticDiscount)
    }

    @Test func `a highlighted record gets no weekday discount until the highlight is taken off`() throws {
        let model = try newRecord(on: tuesday, store: weekdayRule, mode: .highlighted).model
        #expect(!model.mayGetAutomaticDiscount)
        #expect(model.showsHighlightedWeekdayNote)
        #expect(model.showsNoDiscountsNote)
        model.draft.isHighlighted = false
        #expect(model.mayGetAutomaticDiscount)
        #expect(!model.showsNoDiscountsNote)
    }

    // MARK: The price option's rule

    @Test func `a price option with its own discount announces it on any day, for a highlighted record too`() throws {
        for (amountCents, rateBps) in [(1000, nil), (nil, 1500)] as [(Cents?, Int?)] {
            let store = comboDiscountStore(amountCents: amountCents, rateBps: rateBps)
            let model = try newRecord(on: SampleData.businessDate, store: store).model
            #expect(model.mayGetAutomaticDiscount)
            #expect(!model.showsNoDiscountsNote)
            model.draft.isHighlighted = true
            #expect(model.mayGetAutomaticDiscount)
            model.chooseService(.catalog(EditorSamples.body.id))
            #expect(!model.mayGetAutomaticDiscount)
            #expect(model.showsNoDiscountsNote)
        }
    }

    @Test func `a saved record announces it only once the form changed what the discounts depend on`() {
        let model = EditorHarness(store: comboDiscountStore(amountCents: 1000)).model
        #expect(model.showsNoDiscountsNote)
        model.setNote("Neck")
        #expect(!model.mayGetAutomaticDiscount, "the saved answer still holds")
        model.chooseService(.catalog(EditorSamples.combo.id))
        #expect(model.mayGetAutomaticDiscount)
        #expect(!model.showsNoDiscountsNote)
    }

    /// The server prices an unchanged service with the rule in the record's snapshot, not with the catalog's.
    @Test func `a service left as saved keeps the rule saved with it`() {
        let withoutRule = EditorHarness(record: EditorSamples.paidCombo, store: comboDiscountStore(amountCents: 1000)).model
        withoutRule.draft.serviceAmount = 10000
        #expect(withoutRule.isDueOutdated)
        #expect(!withoutRule.mayGetAutomaticDiscount)
        #expect(withoutRule.showsNoDiscountsNote)

        var record = EditorSamples.paidCombo
        record.serviceSnapshot?.automaticDiscountAmountCents = 1000
        record.automaticDiscountSuppressed = true
        let removedBefore = EditorHarness(record: record).model
        #expect(!removedBefore.showsNoDiscountsNote)
        removedBefore.restoreAutomaticDiscount()
        #expect(removedBefore.mayGetAutomaticDiscount)
        #expect(!removedBefore.showsNoDiscountsNote)
    }

    @Test func `the saved automatic discounts stay listed after a change instead of the announcement`() {
        var record = EditorSamples.paidCombo
        record.serviceSnapshot?.automaticDiscountAmountCents = 1000
        record.discountSnapshots = [DiscountSnapshot(
            id: "automatic",
            isCustom: false,
            isAutomatic: true,
            name: "项目时长自动折扣",
            amountCents: 1000,
            position: 0,
        )]
        let model = EditorHarness(record: record).model
        model.draft.serviceAmount = 10000
        #expect(model.isDueOutdated)
        #expect(model.automaticDiscounts.map(\.amountCents) == [1000])
        #expect(!model.mayGetAutomaticDiscount)
        #expect(!model.showsNoDiscountsNote)
    }

    // MARK: Removing it before the first save

    @Test func `the discount can be removed before the first save, and the save says so`() async throws {
        let harness = try newRecord(on: tuesday, store: weekdayRule)
        harness.model.removeAutomaticDiscount()
        #expect(harness.model.draft.automaticDiscountSuppressed, "the section shows 恢复自动折扣")
        #expect(!harness.model.mayGetAutomaticDiscount)
        #expect(!harness.model.showsNoDiscountsNote)
        await harness.model.save()
        #expect(createdDetails(harness)?.automaticDiscountSuppressed == true)
    }

    @Test func `a restored discount is announced again and the save sends nothing about it`() async throws {
        let harness = try newRecord(on: tuesday, store: weekdayRule)
        harness.model.removeAutomaticDiscount()
        harness.model.restoreAutomaticDiscount()
        #expect(harness.model.mayGetAutomaticDiscount)
        await harness.model.save()
        let details = try #require(createdDetails(harness))
        #expect(details.automaticDiscountSuppressed == nil)
    }

    // MARK: Helpers

    /// A new record of Mei's at 5 PM on `date`, with the Combo chosen unless `serviceItemID` is nil.
    private func newRecord(
        on date: BusinessDate,
        store: RecordEditorStore,
        mode: QuickRecordMode = .normal,
        serviceItemID: String? = EditorSamples.combo.id,
    ) throws -> EditorHarness {
        let start = LocalDateTime(date: date, time: EditorSamples.clock(17, 0))
        return try EditorHarness(
            record: .blank(
                seed: NewRecordSeed(employeeMembershipID: SampleData.ID.mei, businessDate: date, mode: mode),
                startAt: StoreTime.instant(start, in: EditorSamples.timeZone),
                store: store,
            ),
            isNew: true,
            store: store,
            initialServiceItemID: serviceItemID,
        )
    }

    /// The sample store without the weekday rule, whose Combo option has its own automatic discount.
    private func comboDiscountStore(amountCents: Cents? = nil, rateBps: Int? = nil) -> RecordEditorStore {
        var store = EditorSamples.store()
        store.catalog.serviceItems[1].priceOptions[0].automaticDiscountAmountCents = amountCents
        store.catalog.serviceItems[1].priceOptions[0].automaticDiscountRateBps = rateBps
        return store
    }

    private func createdDetails(_ harness: EditorHarness) -> UpdateWorkRecordInput? {
        guard case let .createDetailed(input)? = harness.writes.first?.write else { return nil }
        return input.details
    }
}
