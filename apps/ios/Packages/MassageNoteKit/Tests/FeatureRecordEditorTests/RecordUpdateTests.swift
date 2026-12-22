@testable import FeatureRecordEditor
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// `buildRecordUpdate` (web `buildRecordUpdate` of record-editor-draft.ts): `details` hold only what changed, plus
/// the version (tech spec 9.6).
struct RecordUpdateTests {
    private let catalog = SampleData.catalog
    private let zone = EditorSamples.timeZone
    private var body90: ServicePriceOption { EditorSamples.body.priceOptions[1] }

    private func start(_ record: WorkRecord = EditorSamples.pendingBody) -> RecordFormStart {
        RecordFormStart(record: record, isNew: false, catalog: catalog, timeZone: zone)
    }

    private func update(
        _ start: RecordFormStart,
        canManage: Bool = true,
        option: ServicePriceOption? = nil,
        dispatch: DispatchChoice? = nil,
        change: (inout RecordDraft) -> Void = { _ in },
    ) throws(RecordFormError) -> UpdateWorkRecordInput {
        var draft = start.draft
        draft.dispatchExclusionOverride = dispatch
        change(&draft)
        let selected = option ?? catalog.activeService(draft.serviceChoice.itemID)?.priceOptions.first { $0.id == draft.priceChoice }
        let context = RecordSaveContext(
            baseline: start.baseline,
            isNew: false,
            selectedOption: selected,
            canManage: canManage,
            timeZone: zone,
        )
        return try buildRecordUpdate(version: start.baseline.record.version, draft: draft, context: context)
    }

    @Test func `an untouched form sends only the version`() throws {
        #expect(try update(start()) == UpdateWorkRecordInput(version: 1))
        #expect(try update(start(EditorSamples.paidCombo)) == UpdateWorkRecordInput(version: 2))
    }

    @Test func `note and customer type are sent only when changed`() throws {
        let details = try update(start()) {
            $0.note = "Prefers light pressure"
            $0.customerType = nil
        }
        #expect(details.note == "Prefers light pressure")
        #expect(details.customerType == .null)
        #expect(try update(start()) { $0.customerType = .new }.customerType == .value(.new))
    }

    @Test func `a new price option sends the item, option, its minutes and the amount`() throws {
        let details = try update(start()) {
            $0.priceChoice = body90.id
            $0.serviceAmount = 12000
        }
        var expected = UpdateWorkRecordInput(version: 1)
        expected.serviceItemId = EditorSamples.body.id
        expected.servicePriceOptionId = body90.id
        expected.serviceDurationMinutes = 90
        expected.mainServiceAmountCents = 12000
        #expect(details == expected)
    }

    @Test func `another service without a price option is refused`() {
        #expect(throws: RecordFormError(tr("请选择项目时长与价格"))) {
            try update(start()) {
                $0.serviceChoice = .catalog(EditorSamples.combo.id)
                $0.priceChoice = PriceChoice.none
            }
        }
    }

    @Test func `a changed amount alone sends only the amount`() throws {
        let details = try update(start()) { $0.serviceAmount = 7500 }
        var expected = UpdateWorkRecordInput(version: 1)
        expected.mainServiceAmountCents = 7500
        #expect(details == expected)
    }

    @Test func `a blank amount is refused`() {
        #expect(throws: RecordFormError(tr("%@必须是非负金额，最多保留两位小数", tr("主要项目金额")))) {
            try update(start()) { $0.serviceAmount = nil }
        }
    }

    @Test func `a custom service sends its trimmed names, amount and minutes`() throws {
        let details = try update(start()) {
            $0.serviceChoice = .custom
            $0.serviceName = " Back walking "
            $0.serviceShortName = "Back"
            $0.serviceDuration = "45"
            $0.serviceAmount = 7000
        }
        #expect(details.customService == CustomServiceInput(
            name: "Back walking",
            shortName: "Back",
            amountCents: 7000,
            durationMinutes: 45,
        ))
        #expect(details.mainServiceAmountCents == 7000)
        #expect(details.serviceItemId == nil)
    }

    @Test func `a custom service needs 1 to 720 whole minutes`() {
        #expect(throws: RecordFormError(tr("项目时长必须是 1 至 720 分钟的整数"))) {
            try update(start()) {
                $0.serviceChoice = .custom
                $0.serviceName = "Back walking"
                $0.serviceDuration = "0"
            }
        }
    }

    @Test func `owners and managers send a changed commission; employees never do`() throws {
        #expect(try update(start()) { $0.serviceCommission = "55" }.mainServiceCommissionBps == 5500)
        #expect(try update(start()) { $0.serviceCommission = "60" }.mainServiceCommissionBps == nil)
        #expect(try update(start(), canManage: false) { $0.serviceCommission = "55" }.mainServiceCommissionBps == nil)
        #expect(throws: RecordFormError(tr("%@不能超过 100%%", tr("主要项目提成")))) {
            try update(start()) { $0.serviceCommission = "120" }
        }
    }

    @Test func `moved times are sent as instants, a cleared end as null`() throws {
        let details = try update(start()) {
            $0.start = EditorSamples.local(17, 30)
            $0.end = nil
        }
        #expect(details.startAt == EditorSamples.instant(17, 30))
        #expect(details.endAt == .null)
        let later = try update(start()) { $0.end = EditorSamples.local(18, 15) }
        #expect(later.endAt == .value(EditorSamples.instant(18, 15)))
        #expect(later.startAt == nil)
    }

    @Test func `a new employee is sent`() throws {
        #expect(try update(start()) { $0.employeeID = SampleData.ID.anna }.employeeMembershipId == SampleData.ID.anna)
    }

    @Test func `changed add-ons are all sent, custom ones without a source`() throws {
        let details = try update(start()) {
            $0.addons = [
                addonFromItem(SampleData.catalog.addonItems[0], key: "a1"),
                AddonDraft(
                    key: "a2",
                    sourceItemID: customItemID,
                    name: " Cupping ",
                    shortName: "拔罐",
                    amount: 1000,
                    durationMinutes: "",
                    commissionPercent: "50",
                ),
            ]
        }
        #expect(details.addons == [
            AddonInput(
                sourceItemId: .value("77000000-0000-4000-8000-000000000001"),
                isCustom: false,
                name: "Hot stones",
                shortName: "热石",
                amountCents: 1500,
                durationMinutes: .value(15),
            ),
            AddonInput(
                sourceItemId: nil,
                isCustom: true,
                name: "Cupping",
                shortName: "拔罐",
                amountCents: 1000,
                durationMinutes: .null,
                commissionBps: 5000,
            ),
        ])
        let employee = try update(start(), canManage: false) {
            $0.addons = [AddonDraft(
                key: "a",
                sourceItemID: customItemID,
                name: "Cupping",
                shortName: "",
                amount: 1000,
                durationMinutes: "10",
                commissionPercent: "50",
            )]
        }
        #expect(employee.addons?.first?.commissionBps == nil)
    }

    @Test func `an add-on without an amount is refused with its name`() {
        #expect(throws: RecordFormError(tr("%@必须是非负金额，最多保留两位小数", tr("额外项目“%@”金额", "Cupping")))) {
            try update(start()) {
                $0.addons = [AddonDraft(
                    key: "a",
                    sourceItemID: customItemID,
                    name: "Cupping",
                    shortName: "",
                    amount: nil,
                    durationMinutes: "",
                    commissionPercent: "",
                )]
            }
        }
    }

    @Test func `changed discounts are sent as amounts or rates`() throws {
        let details = try update(start()) {
            $0.discounts = [
                DiscountDraft(key: "d1", sourceItemID: "77000000-0000-4000-8000-000000000002", name: "熟客优惠", amount: "10"),
                DiscountDraft(key: "d2", sourceItemID: customItemID, name: " Birthday ", amount: "15%"),
            ]
        }
        #expect(details.discounts == [
            WorkRecordDiscountInput(
                sourceItemId: .value("77000000-0000-4000-8000-000000000002"),
                isCustom: false,
                name: "熟客优惠",
                amountCents: 1000,
                rateBps: .null,
            ),
            WorkRecordDiscountInput(sourceItemId: nil, isCustom: true, name: "Birthday", amountCents: 0, rateBps: .value(1500)),
        ])
        #expect(throws: RecordFormError(tr("折扣请输入非负金额或 0–100% 的百分比，最多两位小数"))) {
            try update(start()) { $0.discounts = [DiscountDraft(key: "d", sourceItemID: customItemID, name: "x", amount: "ten")] }
        }
    }

    @Test func `the saved manual discount is not resent when untouched`() throws {
        let anna = start(SampleData.annaRecords[2])
        #expect(anna.draft.discounts.map(\.amount) == ["10"])
        #expect(try update(anna).discounts == nil)
        #expect(try update(anna) { $0.discounts = [] }.discounts == [])
    }

    @Test func `flags are sent when changed; 不算排工 only as the user's own choice`() throws {
        let details = try update(start(), dispatch: .excluded) {
            $0.automaticDiscountSuppressed = true
            $0.isHighlighted = true
        }
        #expect(details.automaticDiscountSuppressed == true)
        #expect(details.isHighlighted == true)
        #expect(details.isDispatchExcluded == true)
        #expect(try update(start(), dispatch: .counted).isDispatchExcluded == false)
        #expect(try update(start()).isDispatchExcluded == nil)
    }
}
