@testable import FeatureRecordEditor
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// `planRecordSave`: the endpoint table of tech spec 9.6 and the save bodies of record-editor.tsx (`saveRecord`,
/// `saveDetailedRecord`, `saveDetails`).
struct RecordWriteTests {
    private let zone = EditorSamples.timeZone

    private func plan(
        _ record: WorkRecord = EditorSamples.pendingBody,
        isNew: Bool = false,
        change: (inout RecordDraft) -> Void = { _ in },
    ) throws(RecordFormError) -> RecordWrite {
        let start = RecordFormStart(record: record, isNew: isNew, catalog: SampleData.catalog, timeZone: zone)
        var draft = start.draft
        change(&draft)
        let option = SampleData.catalog.activeService(draft.serviceChoice.itemID)?.priceOptions.first { $0.id == draft.priceChoice }
        let context = RecordSaveContext(baseline: start.baseline, isNew: isNew, selectedOption: option, canManage: true, timeZone: zone)
        return try planRecordSave(draft, context: context)
    }

    private static func zeroPayment(version: Int) -> ConfirmPaymentInput {
        ConfirmPaymentInput(
            version: version,
            cashServiceCents: 0,
            cardServiceCents: 0,
            giftCardSerialNumber: .null,
            giftCardServiceCents: 0,
            cashTipCents: 0,
            cardTipCents: 0,
            giftCardTipCents: 0,
        )
    }

    private func blank(mode: QuickRecordMode = .normal) -> WorkRecord {
        WorkRecord.blank(
            seed: NewRecordSeed(
                employeeMembershipID: SampleData.ID.mei,
                businessDate: SampleData.businessDate,
                customerType: .new,
                mode: mode,
            ),
            startAt: EditorSamples.instant(18, 15),
            store: EditorSamples.store(),
        )
    }

    // MARK: Saved records

    @Test func `a pending record saved without payment uses PATCH with the changed details`() throws {
        let write = try plan { $0.note = "Neck" }
        var details = UpdateWorkRecordInput(version: 1)
        details.note = "Neck"
        #expect(write == .patch(recordID: SampleData.ID.record(4), details))
    }

    @Test func `typing a payment saves details and payment together`() throws {
        let write = try plan {
            $0.cardService = 8000
            $0.cashTip = 1500
        }
        let payment = ConfirmPaymentInput(
            version: 1,
            cardServiceCents: 8000,
            giftCardServiceCents: 0,
            cashTipCents: 1500,
            cardTipCents: 0,
            giftCardTipCents: 0,
        )
        #expect(write == .save(
            recordID: SampleData.ID.record(4),
            SaveWorkRecordInput(details: UpdateWorkRecordInput(version: 1), payment: payment),
        ))
    }

    @Test func `a confirmed record cleared to zero is saved with an all-zero payment and no gift card`() throws {
        let write = try plan(EditorSamples.paidCombo) {
            $0.cardService = 0
            $0.cardTip = nil
        }
        let expected = SaveWorkRecordInput(details: UpdateWorkRecordInput(version: 2), payment: Self.zeroPayment(version: 2))
        #expect(write == .save(recordID: SampleData.ID.record(1), expected))
    }

    @Test func `an untouched confirmed record still uses save, at its version`() throws {
        guard case let .save(_, input) = try plan(EditorSamples.paidCombo) else {
            Issue.record("expected save")
            return
        }
        #expect(input.details == UpdateWorkRecordInput(version: 2))
        #expect(input.payment.cardServiceCents == 11000)
        #expect(input.payment.cardTipCents == 2500)
        #expect(input.payment.version == 2)
    }

    @Test func `a payment without a service is refused`() {
        #expect(throws: RecordFormError(tr("请先选择项目"))) {
            try plan(blank(), isNew: true) { $0.cashService = 5000 }
        }
    }

    @Test func `tips without any service amount are refused`() {
        #expect(throws: RecordFormError(tr("现金、刷卡和礼物卡大费至少填写一项；免费服务请填写 0"))) {
            try plan { $0.cardTip = 500 }
        }
    }

    @Test func `an end before the start is refused`() {
        #expect(throws: RecordFormError(tr("结束时间不能早于开始时间，请调整开始时间或项目时长"))) {
            try plan { $0.end = EditorSamples.local(16, 0) }
        }
    }

    // MARK: Gift card

    @Test func `a gift card payment sends the identity as typed, trimmed`() throws {
        guard case let .save(_, input) = try plan(change: {
            $0.usesGiftCard = true
            $0.giftCardSerialNumber = " 1042 "
            $0.giftCardService = 8000
        }) else {
            Issue.record("expected save")
            return
        }
        #expect(input.payment.giftCardSerialNumber == .value("1042"))
        #expect(input.payment.giftCardServiceCents == 8000)
        #expect(input.payment.giftCardTipCents == 0)
        #expect(input.payment.cashServiceCents == nil)
    }

    @Test func `a gift card needs an identity and an amount`() {
        #expect(throws: RecordFormError(tr("请填写礼物卡序列号或用户名"))) {
            try plan {
                $0.usesGiftCard = true
                $0.giftCardService = 8000
            }
        }
        #expect(throws: RecordFormError(tr("使用礼物卡时，大费或小费金额必须大于 0"))) {
            try plan {
                $0.usesGiftCard = true
                $0.giftCardSerialNumber = "amy.w"
                $0.giftCardService = 0
                $0.cardService = 8000
            }
        }
    }

    // MARK: Handoff split

    @Test func `a handoff split goes with a confirmed payment`() throws {
        guard case let .save(_, input) = try plan(change: {
            $0.cardService = 8000
            $0.usesHandoff = true
            $0.handoffRecipient = SampleData.ID.anna
            $0.handoffAmount = 2000
        }) else {
            Issue.record("expected save")
            return
        }
        #expect(input.handoffSplit == .value(HandoffSplitInput(recipientMembershipId: SampleData.ID.anna, amountCents: 2000)))
    }

    @Test func `a handoff split is checked`() {
        #expect(throws: RecordFormError(tr("确认客人付款后才可登记接手分成"))) {
            try plan {
                $0.usesHandoff = true
                $0.handoffRecipient = SampleData.ID.anna
                $0.handoffAmount = 2000
            }
        }
        #expect(throws: RecordFormError(tr("请选择另一位员工收取分成"))) {
            try plan {
                $0.cardService = 8000
                $0.usesHandoff = true
                $0.handoffRecipient = SampleData.ID.mei
                $0.handoffAmount = 2000
            }
        }
        #expect(throws: RecordFormError(tr("分成金额必须大于 0"))) {
            try plan {
                $0.cardService = 8000
                $0.usesHandoff = true
                $0.handoffRecipient = SampleData.ID.anna
                $0.handoffAmount = 0
            }
        }
    }

    @Test func `a saved split is left out when unchanged and cleared with null`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-handoff")
        guard case let .save(_, unchanged) = try plan(record) else {
            Issue.record("expected save")
            return
        }
        #expect(unchanged.handoffSplit == nil)
        guard case let .save(_, cleared) = try plan(record, change: { $0.usesHandoff = false }) else {
            Issue.record("expected save")
            return
        }
        #expect(cleared.handoffSplit == .null)
        guard case let .save(_, changed) = try plan(record, change: { $0.handoffAmount = 2500 }) else {
            Issue.record("expected save")
            return
        }
        #expect(changed.handoffSplit == .value(HandoffSplitInput(recipientMembershipId: SampleData.ID.grace, amountCents: 2500)))
    }

    /// Both servers answer 409 `HANDOFF_PAYER_CHANGED` when the employee changes and the split is left out, so an
    /// unchanged split is sent with the new employee, as the web always does.
    @Test func `a new employee sends the saved split unchanged`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-handoff")
        guard case let .save(_, input) = try plan(record, change: { $0.employeeID = SampleData.ID.anna }) else {
            Issue.record("expected save")
            return
        }
        #expect(input.details.employeeMembershipId == SampleData.ID.anna)
        #expect(input.handoffSplit == .value(HandoffSplitInput(recipientMembershipId: SampleData.ID.grace, amountCents: 2000)))
    }

    // MARK: New records

    @Test func `a new record is created in one write at version 1, without payment while nothing was collected`() throws {
        let write = try plan(blank(), isNew: true) {
            $0.serviceChoice = .catalog(EditorSamples.combo.id)
            $0.priceChoice = EditorSamples.combo.priceOptions[0].id
            $0.serviceAmount = 11000
        }
        var details = UpdateWorkRecordInput(version: 1)
        details.serviceItemId = EditorSamples.combo.id
        details.servicePriceOptionId = EditorSamples.combo.priceOptions[0].id
        details.serviceDurationMinutes = 90
        details.mainServiceAmountCents = 11000
        let create = CreateWorkRecordInput(
            employeeMembershipId: SampleData.ID.mei,
            startAt: EditorSamples.instant(18, 15),
            customerType: .value(.new),
            serviceItemId: EditorSamples.combo.id,
            servicePriceOptionId: EditorSamples.combo.priceOptions[0].id,
            serviceDurationMinutes: 90,
            isHighlighted: false,
        )
        #expect(write == .createDetailed(CreateDetailedWorkRecordInput(create: create, details: details)))
    }

    @Test func `a new record with a payment sends it at version 1`() throws {
        guard case let .createDetailed(input) = try plan(blank(), isNew: true, change: {
            $0.serviceChoice = .catalog(EditorSamples.combo.id)
            $0.priceChoice = EditorSamples.combo.priceOptions[0].id
            $0.serviceAmount = 11000
            $0.cashService = 11000
        }) else {
            Issue.record("expected createDetailed")
            return
        }
        #expect(input.payment?.version == 1)
        #expect(input.payment?.cashServiceCents == 11000)
        #expect(input.details.version == 1)
    }

    @Test func `a new record without a service sends its minutes in create`() throws {
        guard case let .createDetailed(input) = try plan(blank(), isNew: true) else {
            Issue.record("expected createDetailed")
            return
        }
        #expect(input.create.durationMinutes == .value(60))
        #expect(input.create.serviceItemId == nil)
        #expect(input.payment == nil)
    }

    @Test func `a new record's 不算排工 follows the seed unless the user changes it`() throws {
        func create(_ mode: QuickRecordMode, _ choice: DispatchChoice? = nil) throws -> CreateWorkRecordInput? {
            let write = try plan(blank(mode: mode), isNew: true) { $0.dispatchExclusionOverride = choice }
            guard case let .createDetailed(input) = write else { return nil }
            #expect(input.details.isDispatchExcluded == nil)
            return input.create
        }
        let plain = try #require(try create(.normal))
        #expect(plain.isDispatchExcluded == nil)
        #expect(plain.isHighlighted == false)
        #expect(try create(.dispatchExcluded)?.isDispatchExcluded == true)
        #expect(try create(.dispatchExcluded, .counted)?.isDispatchExcluded == false)
        #expect(try create(.normal, .excluded)?.isDispatchExcluded == true)
        let highlighted = try #require(try create(.highlighted))
        #expect(highlighted.isHighlighted == true)
        #expect(highlighted.isDispatchExcluded == nil)
    }

    @Test func `a new placeholder sends only the employee and the time`() throws {
        let write = try planPlaceholderCreate(employeeID: SampleData.ID.grace, start: EditorSamples.local(19, 30), timeZone: zone)
        #expect(write == .createPlaceholder(CreateWorkRecordInput(
            employeeMembershipId: SampleData.ID.grace,
            startAt: EditorSamples.instant(19, 30),
            isPlaceholder: true,
        )))
    }
}
