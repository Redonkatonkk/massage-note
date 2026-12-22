@testable import FeatureRecordEditor
import Foundation
import MNCore
import MNModels
@testable import MNStrings
import MNTestSupport
import Testing

/// What a `RecordFormModel` lets the user do and shows: read-only rules (tech spec 9.6, record-editor.tsx:588-590),
/// the status pill, amounts from the server, gift card identity and field changes that move other fields.
@MainActor
struct RecordFormStateTests {

    // MARK: Read-only rules

    @Test func `a closed day is read-only; owners may ask to cancel the closing, employees may not`() {
        let owner = EditorHarness(isDayClosed: true)
        #expect(owner.model.readOnlyReason == .dayClosed(SampleData.businessDate))
        #expect(owner.model.readOnlyMessage == tr("这个营业日已经日结，请先取消日结再保存。"))
        #expect(!owner.model.canEdit)
        #expect(!owner.model.canSave)
        #expect(!owner.model.canDelete)
        #expect(owner.model.canRequestCancelClosing)
        #expect(owner.model.hasBottomActions)
        #expect(owner.model.statusText == tr("待结账"))

        let employee = EditorHarness(isDayClosed: true, store: EditorSamples.store(role: .employee))
        #expect(!employee.model.canRequestCancelClosing)
        #expect(!employee.model.hasBottomActions)
        employee.model.requestCancelClosing()
        #expect(employee.finished.outcomes.isEmpty)
    }

    @Test func `a placeholder on a closed day says to cancel the closing before deleting it`() {
        let harness = EditorHarness(record: EditorSamples.placeholder, isDayClosed: true)
        #expect(harness.model.kind == .placeholder)
        #expect(harness.model.readOnlyMessage == tr("这个营业日已经日结，请先取消日结再删除占位。"))
        #expect(!harness.model.canDelete)
        #expect(!harness.model.canSave)
        #expect(harness.model.canRequestCancelClosing)
    }

    @Test func `an employee sees another day's record read-only; owners can still change it`() throws {
        let yesterday = try Fixture.decode(WorkRecord.self, "work-record-handoff")
        let employee = EditorHarness(record: yesterday, store: EditorSamples.store(role: .employee))
        #expect(employee.model.readOnlyReason == .history)
        #expect(employee.model.readOnlyMessage == tr("历史记录只读"))
        #expect(!employee.model.canRequestCancelClosing)
        #expect(employee.model.statusText == tr("已结账"))

        let owner = EditorHarness(record: yesterday)
        #expect(owner.model.readOnlyReason == nil)
        #expect(owner.model.canEdit)

        let today = EditorHarness(store: EditorSamples.store(role: .employee))
        #expect(today.model.canEdit)
    }

    @Test func `a chip's money area opens with 刷卡大费 focused`() {
        #expect(EditorHarness(focus: .cardServiceFee).model.initialFocus == .cardServiceFee)
        #expect(EditorHarness().model.initialFocus == nil)
    }

    // MARK: Header and status

    @Test func `the title names the service and the employee`() {
        #expect(EditorHarness(record: EditorSamples.paidCombo).model.title == "Combo · Mei Lin")
        #expect(EditorHarness(record: EditorSamples.placeholder).model.title == tr("占位") + " · Grace Wu")
    }

    @Test func `in English a custom service keeps its name in the title and a catalog service is translated`() {
        var record = EditorSamples.paidCombo
        record.serviceSnapshot?.name = "头部按摩"
        MNStrings.$languageOverride.withValue(.english) {
            #expect(EditorHarness(record: record).model.title == "Head Massage · Mei Lin")
            record.serviceSnapshot?.sourceServiceItemId = nil
            record.serviceSnapshot?.isCustom = true
            #expect(EditorHarness(record: record).model.title == "头部按摩 · Mei Lin")
        }
    }

    @Test func `the pill says what saving will do`() {
        let harness = EditorHarness()
        #expect(harness.model.statusText == tr("保存后：待结账"))
        harness.model.draft.cashService = 0
        #expect(harness.model.statusText == tr("保存后：待结账"))
        harness.model.draft.cashTip = 500
        #expect(harness.model.statusText == tr("保存后：已结账"))
        #expect(harness.model.statusIsConfirmed)

        let paid = EditorHarness(record: EditorSamples.paidCombo)
        #expect(paid.model.statusText == tr("保存后：已结账"))
        paid.model.draft.cardService = 0
        paid.model.draft.cardTip = 0
        #expect(paid.model.statusText == tr("保存后：待结账"))
    }

    // MARK: Amounts

    @Test func `the 折后应收 is the server's, marked outdated once the service changes`() {
        let harness = EditorHarness(record: EditorSamples.paidCombo)
        #expect(harness.model.dueText == "$110.00")
        #expect(harness.model.dueNote == nil)
        #expect(harness.model.collectedText == "$110.00")
        #expect(harness.model.paymentDifferenceText == nil)
        harness.model.draft.serviceAmount = 10000
        #expect(harness.model.dueNote == tr("保存后更新"))
        #expect(harness.model.isDueOutdated)
    }

    @Test func `a collected amount that differs from 折后应收 is shown, not blocked`() {
        let harness = EditorHarness(record: EditorSamples.paidCombo)
        harness.model.draft.cardService = 10000
        #expect(harness.model.paymentDifferenceCents == -1000)
        #expect(harness.model.paymentDifferenceText == tr("实收比折后应收少 %@", "$10.00"))
        harness.model.draft.cashService = 1500
        #expect(harness.model.paymentDifferenceText == tr("实收比折后应收多 %@", "$5.00"))
    }

    @Test func `a new record has no 折后应收 until it is saved`() {
        let harness = EditorHarness(record: newRecord(), isNew: true)
        #expect(harness.model.dueText == tr("未填写"))
        #expect(harness.model.dueNote == tr("保存后计算"))
        #expect(harness.model.collectedText == tr("未填写"))
    }

    @Test func `the saved wage is shown for saved records with 保存后更新 once changed`() {
        let harness = EditorHarness(record: EditorSamples.paidCombo)
        #expect(harness.model.serviceSummary == tr("原价 %@", "$110.00") + " · " + tr("已保存的大费工资 %@", "$66.00"))
        harness.model.setNote("Neck")
        #expect(harness.model.serviceSummary?.hasSuffix(" · " + tr("保存后更新")) == true)
        let new = EditorHarness(record: newRecord(), isNew: true, initialServiceItemID: EditorSamples.combo.id)
        #expect(new.model.serviceSummary == tr("原价 %@", "$110.00"))
    }

    // MARK: Gift card and handoff

    @Test func `the gift card identity is recognized as typed`() {
        let harness = EditorHarness()
        #expect(harness.model.giftCardSummary == tr("未使用"))
        harness.model.draft.usesGiftCard = true
        #expect(harness.model.giftCardIdentityHint == tr("四位数字自动识别为序列号，其他内容识别为用户名。"))
        harness.model.setGiftCardIdentity("1042")
        #expect(harness.model.giftCardIdentity == .serialNumber("1042"))
        #expect(harness.model.giftCardIdentityHint == tr("识别为实体卡序列号"))
        harness.model.draft.giftCardService = 8000
        #expect(harness.model.giftCardSummary == "#1042 · $80.00")
        harness.model.setGiftCardIdentity("amy.w")
        #expect(harness.model.giftCardIdentityHint == tr("识别为网上卖卡的用户名"))
        harness.model.setGiftCardIdentity(String(repeating: "a", count: 130))
        #expect(harness.model.draft.giftCardSerialNumber.count == 120)
    }

    @Test func `a saved gift card payment opens as used`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-gift-card")
        let harness = EditorHarness(record: record)
        #expect(harness.model.draft.usesGiftCard)
        #expect(harness.model.giftCardSummary == "#1038 · $110.00")
    }

    @Test func `split recipients are other active service providers`() throws {
        let harness = EditorHarness()
        #expect(harness.model.handoffRecipientChoices.map(\.title) == ["Anna Chen", "Grace Wu"])
        #expect(harness.model.handoffSummary == tr("无"))
        harness.model.draft.usesHandoff = true
        #expect(harness.model.handoffSummary == tr("请选择收款员工") + " · " + tr("未填写"))
        harness.model.draft.handoffRecipient = SampleData.ID.anna
        harness.model.draft.handoffAmount = 2000
        #expect(harness.model.handoffSummary == "Anna Chen · $20.00")
        #expect(harness.model.handoffNote == tr("实付后扣本单员工现金收入"))

        let saved = try EditorHarness(record: Fixture.decode(WorkRecord.self, "work-record-handoff"))
        #expect(saved.model.handoffNote == tr("实付后扣店内现金余额及实付日总收入"))
        #expect(saved.model.handoffSummary == "Grace Wu · $20.00")
    }

    // MARK: Field changes

    @Test func `choosing a price option moves the minutes, the amount and the end`() {
        let harness = EditorHarness()
        harness.model.chooseServicePrice(EditorSamples.body.priceOptions[1].id)
        #expect(harness.model.draft.serviceDuration == "90")
        #expect(harness.model.draft.serviceAmount == 12000)
        #expect(harness.model.draft.end == EditorSamples.local(18, 30))
        #expect(harness.model.endTimeText == tr("结束 %@", "6:30 PM"))
    }

    @Test func `choosing another service takes its default option`() {
        let harness = EditorHarness()
        harness.model.chooseService(.catalog(EditorSamples.combo.id))
        #expect(harness.model.draft.priceChoice == EditorSamples.combo.priceOptions[0].id)
        #expect(harness.model.draft.serviceAmount == 11000)
        #expect(harness.model.draft.serviceDuration == "90")
        harness.model.chooseService(.catalog(EditorSamples.body.id))
        #expect(harness.model.draft.priceChoice == EditorSamples.body.priceOptions[1].id)
    }

    @Test func `a new start keeps the length of the record`() {
        let harness = EditorHarness()
        harness.model.changeStart(EditorSamples.clock(17, 30))
        #expect(harness.model.draft.start == EditorSamples.local(17, 30))
        #expect(harness.model.draft.end == EditorSamples.local(18, 30))
        #expect(harness.model.timeProblem == nil)
    }

    @Test func `an add-on's minutes lengthen the record`() {
        let harness = EditorHarness()
        harness.model.addAddon()
        #expect(harness.model.draft.addons.count == 1)
        #expect(harness.model.draft.end == EditorSamples.local(18, 15))
        let key = harness.model.draft.addons[0].key
        harness.model.changeAddonDuration(key, "30")
        #expect(harness.model.draft.end == EditorSamples.local(18, 30))
        harness.model.removeAddon(key)
        #expect(harness.model.draft.end == EditorSamples.local(18, 0))
    }

    @Test func `the 不算排工 chip follows the store rule for highlighted records until the user chooses`() {
        let harness = EditorHarness(store: EditorSamples.store(excludeHighlightedFromDispatch: true))
        #expect(!harness.model.isDispatchExcluded)
        harness.model.draft.isHighlighted = true
        #expect(harness.model.isDispatchExcluded)
        harness.model.toggleDispatchExcluded()
        #expect(harness.model.draft.dispatchExclusionOverride == .counted)
        #expect(!harness.model.isDispatchExcluded)
    }

    @Test func `a note is cut at 2000 characters`() {
        let harness = EditorHarness()
        harness.model.setNote(String(repeating: "n", count: 2100))
        #expect(harness.model.draft.note.count == 2000)
    }

    /// The server and the web's `maxLength` count UTF-16 units; one of these emoji is five.
    @Test func `texts with emoji are cut at the length the server counts`() {
        let harness = EditorHarness()
        let family = "👩‍👧"
        harness.model.setNote(String(repeating: family, count: 2000))
        #expect(harness.model.draft.note == String(repeating: family, count: 400))
        harness.model.setGiftCardIdentity(String(repeating: family, count: 120))
        #expect(harness.model.draft.giftCardSerialNumber == String(repeating: family, count: 24))

        harness.model.addAddon()
        let key = harness.model.draft.addons[0].key
        harness.model.selectAddon(key, sourceItemID: customItemID)
        harness.model.renameCustomAddon(key, String(repeating: family, count: 30))
        #expect(harness.model.draft.addons[0].name == String(repeating: family, count: 24))
        #expect(harness.model.draft.addons[0].shortName == String(repeating: family, count: 6))
    }

    @Test func `the names of custom items are cut at the server's limits`() {
        let harness = EditorHarness()
        let long = String(repeating: "n", count: 200)
        harness.model.chooseService(.custom)
        harness.model.renameService(long)
        harness.model.renameServiceShort(long)
        #expect(harness.model.draft.serviceName.count == 120)
        #expect(harness.model.draft.serviceShortName.count == 30)

        harness.model.addAddon()
        let addon = harness.model.draft.addons[0].key
        harness.model.selectAddon(addon, sourceItemID: customItemID)
        harness.model.renameCustomAddon(addon, long)
        #expect(harness.model.draft.addons[0].name.count == 120)

        harness.model.addDiscount()
        let discount = harness.model.draft.discounts[0].key
        harness.model.selectDiscount(discount, sourceItemID: customItemID)
        harness.model.renameCustomDiscount(discount, long)
        #expect(harness.model.draft.discounts[0].name.count == 120)
    }

    private func newRecord() -> WorkRecord {
        .blank(
            seed: NewRecordSeed(employeeMembershipID: SampleData.ID.mei, businessDate: SampleData.businessDate),
            startAt: EditorSamples.now,
            store: EditorSamples.store(),
        )
    }
}
