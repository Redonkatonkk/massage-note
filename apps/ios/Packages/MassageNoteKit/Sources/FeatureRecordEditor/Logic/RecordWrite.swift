import Foundation
import MNCore
import MNModels
import MNStrings

// Which endpoint a save uses and its body (tech spec 9.6 table; `saveRecord`, `saveDetailedRecord` and
// `saveDetails` of apps/web/app/record-editor.tsx:563-737).

/// One write of the editor, kept whole so an uncertain write is retried exactly as sent (tech spec 7.6).
enum RecordWrite: Equatable {
    /// `POST …/work-records/detailed`: a new record, both versions 1.
    case createDetailed(CreateDetailedWorkRecordInput)
    /// `POST …/work-records/:id/save`: details and payment at the record's version.
    case save(recordID: String, SaveWorkRecordInput)
    /// `PATCH …/work-records/:id`: changed details only.
    case patch(recordID: String, UpdateWorkRecordInput)
    /// `POST …/work-records` with `isPlaceholder: true`: a new placeholder (seed mode `.placeholder`).
    case createPlaceholder(CreateWorkRecordInput)
    /// `DELETE …/work-records/:id`.
    case delete(recordID: String, DeleteWorkRecordInput)

    var isDelete: Bool {
        if case .delete = self { return true }
        return false
    }
}

/// Everything a save needs besides the draft.
struct RecordSaveContext {
    var baseline: RecordBaseline
    var isNew: Bool
    var selectedOption: ServicePriceOption?
    var canManage: Bool
    var timeZone: TimeZone
}

/// The write for the save button (web `saveRecord`). Throws the web's message when the form cannot be saved.
func planRecordSave(_ draft: RecordDraft, context: RecordSaveContext) throws(RecordFormError) -> RecordWrite {
    let record = context.baseline.record
    let willConfirmPayment = shouldConfirmPaymentOnSave(PaymentDraftText(status: record.status, draft: draft))
    if draft.serviceChoice == .unassigned, willConfirmPayment { throw RecordFormError(tr("请先选择项目")) }
    let start = try storeInstant(draft.start, in: context.timeZone)
    if let problem = StoreTime.recordTimeProblem(start: draft.start, end: draft.end) {
        throw RecordFormError(recordTimeMessage(problem))
    }
    let version = record.version
    if !context.isNew, !draft.usesHandoff, !willConfirmPayment, record.status != .confirmed {
        return try .patch(recordID: record.id, buildRecordUpdate(version: version, draft: draft, context: context))
    }
    let details = try buildRecordUpdate(version: version, draft: draft, context: context)
    let payment = try paymentInput(draft, version: version, willConfirm: willConfirmPayment)
    let handoff = try handoffSplit(draft, record: record, willConfirm: willConfirmPayment)
    guard context.isNew else {
        return .save(recordID: record.id, SaveWorkRecordInput(details: details, payment: payment, handoffSplit: handoff))
    }
    let create = CreateWorkRecordInput(
        employeeMembershipId: draft.employeeID,
        startAt: start,
        customerType: draft.customerType.map { .value($0) } ?? .null,
        durationMinutes: draft.serviceChoice == .unassigned
            ? (serviceDurationValue(draft.serviceDuration).map { .value($0) } ?? .null) : nil,
        serviceItemId: details.serviceItemId,
        servicePriceOptionId: details.servicePriceOptionId,
        serviceDurationMinutes: details.serviceDurationMinutes,
        customService: details.customService,
        isHighlighted: draft.isHighlighted,
        isDispatchExcluded: draft.dispatchExclusionOverride.map(\.isExcluded) ?? (record.isDispatchExcluded ? true : nil),
    )
    return .createDetailed(CreateDetailedWorkRecordInput(
        create: create,
        details: details,
        payment: willConfirmPayment ? payment : nil,
        handoffSplit: handoff,
    ))
}

/// A new placeholder: only the employee and the time (tech spec 9.5, `占位`).
func planPlaceholderCreate(employeeID: String, start: LocalDateTime, timeZone: TimeZone) throws(RecordFormError) -> RecordWrite {
    try .createPlaceholder(CreateWorkRecordInput(
        employeeMembershipId: employeeID,
        startAt: storeInstant(start, in: timeZone),
        isPlaceholder: true,
    ))
}

/// The payment of a save: all six amounts 0 and no gift card while nothing was collected (the record stays
/// pending); otherwise the amounts typed, blanks as 0, and at least one service amount.
private func paymentInput(_ draft: RecordDraft, version: Int, willConfirm: Bool) throws(RecordFormError) -> ConfirmPaymentInput {
    guard willConfirm else {
        return ConfirmPaymentInput(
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
    var giftCardSerialNumber: Nullable<String>?
    var giftCardService: Cents = 0
    var giftCardTip: Cents = 0
    if draft.usesGiftCard {
        let serialNumber = draft.giftCardSerialNumber.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !serialNumber.isEmpty else { throw RecordFormError(tr("请填写礼物卡序列号或用户名")) }
        giftCardService = draft.giftCardService ?? 0
        giftCardTip = draft.giftCardTip ?? 0
        guard giftCardService + giftCardTip > 0 else { throw RecordFormError(tr("使用礼物卡时，大费或小费金额必须大于 0")) }
        giftCardSerialNumber = .value(serialNumber)
    }
    guard draft.cashService != nil || draft.cardService != nil || draft.usesGiftCard else {
        throw RecordFormError(tr("现金、刷卡和礼物卡大费至少填写一项；免费服务请填写 0"))
    }
    return ConfirmPaymentInput(
        version: version,
        cashServiceCents: draft.cashService,
        cardServiceCents: draft.cardService,
        giftCardSerialNumber: giftCardSerialNumber,
        giftCardServiceCents: giftCardService,
        cashTipCents: draft.cashTip ?? 0,
        cardTipCents: draft.cardTip ?? 0,
        giftCardTipCents: giftCardTip,
    )
}

/// The handoff split of a save: the split when one is set and the payment is confirmed (left out when it equals
/// the saved one and the employee is unchanged, tech spec 9.6), `null` to clear a saved split, nil to leave it alone.
/// A new employee always sends the split: both servers refuse a payer change without it (409
/// `HANDOFF_PAYER_CHANGED`) and then recompute where the split's money comes from.
private func handoffSplit(_ draft: RecordDraft, record: WorkRecord, willConfirm: Bool) throws(RecordFormError)
    -> Nullable<HandoffSplitInput>? {
    let hasSavedSplit = (record.handoffAmountCents ?? 0) != 0
    if draft.usesHandoff, willConfirm {
        guard !draft.handoffRecipient.isEmpty, draft.handoffRecipient != draft.employeeID else {
            throw RecordFormError(tr("请选择另一位员工收取分成"))
        }
        let amountCents = try requiredCents(draft.handoffAmount, label: tr("分成实付金额"))
        guard amountCents > 0 else { throw RecordFormError(tr("分成金额必须大于 0")) }
        if hasSavedSplit, draft.employeeID == record.employeeMembershipId,
           draft.handoffRecipient == record.handoffRecipientMembershipId, amountCents == record.handoffAmountCents {
            return nil
        }
        return .value(HandoffSplitInput(recipientMembershipId: draft.handoffRecipient, amountCents: amountCents))
    }
    if draft.usesHandoff, !hasSavedSplit { throw RecordFormError(tr("确认客人付款后才可登记接手分成")) }
    return hasSavedSplit ? .null : nil
}
