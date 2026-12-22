import Foundation
import MNCore
import MNModels
import MNStrings

// `buildRecordUpdate` of apps/web/lib/record-editor-draft.ts: the `details` of a save (PATCH body, `details` of
// save and detailed create) holding only what the user changed, plus `version` (tech spec 9.6).

/// What the form started from, to tell changed fields from unchanged ones.
struct RecordBaseline {
    /// The saved record (for a new record, the unsaved blank one built from the seed).
    var record: WorkRecord
    var initialStart: LocalDateTime
    var initialEnd: LocalDateTime?
    var savedPriceChoice: String
    var initialAddons: [AddonDraft]
    var initialDiscounts: [DiscountDraft]
}

/// The details of a save. `context.selectedOption` is the catalog option of `draft.priceChoice`;
/// `context.canManage` decides whether commissions are sent; a new record's 不算排工 goes in `create`, not here.
func buildRecordUpdate(version: Int, draft: RecordDraft, context: RecordSaveContext) throws(RecordFormError) -> UpdateWorkRecordInput {
    let baseline = context.baseline
    let timeZone = context.timeZone
    let record = baseline.record
    var payload = UpdateWorkRecordInput(version: version)
    // The web sends `note` and `customerType` every time; tech spec 9.6 sends changed fields only.
    if draft.note != record.note { payload.note = draft.note }
    if draft.customerType != record.customerType {
        payload.customerType = draft.customerType.map { .value($0) } ?? .null
    }
    if draft.employeeID != record.employeeMembershipId { payload.employeeMembershipId = draft.employeeID }
    if draft.start != baseline.initialStart { payload.startAt = try storeInstant(draft.start, in: timeZone) }
    if draft.end != baseline.initialEnd {
        payload.endAt = try draft.end.map { local throws(RecordFormError) in try .value(storeInstant(local, in: timeZone)) } ?? .null
    }
    if draft.serviceChoice != .unassigned {
        try applyService(
            to: &payload,
            draft: draft,
            baseline: baseline,
            selectedOption: context.selectedOption,
            canManage: context.canManage,
        )
    }
    if draft.addons.map(\.signature) != baseline.initialAddons.map(\.signature) {
        payload.addons = try draft.addons.map { item throws(RecordFormError) in try addonInput(item, canManage: context.canManage) }
    }
    if draft.discounts.map(\.signature) != baseline.initialDiscounts.map(\.signature) {
        payload.discounts = try draft.discounts.map { item throws(RecordFormError) in try discountInput(item) }
    }
    if draft.automaticDiscountSuppressed != record.automaticDiscountSuppressed {
        payload.automaticDiscountSuppressed = draft.automaticDiscountSuppressed
    }
    if !context.isNew, let choice = draft.dispatchExclusionOverride { payload.isDispatchExcluded = choice.isExcluded }
    if draft.isHighlighted != record.isHighlighted { payload.isHighlighted = draft.isHighlighted }
    return payload
}

private func applyService(
    to payload: inout UpdateWorkRecordInput,
    draft: RecordDraft,
    baseline: RecordBaseline,
    selectedOption: ServicePriceOption?,
    canManage: Bool,
) throws(RecordFormError) {
    let service = baseline.record.serviceSnapshot
    let originalChoice: ServiceChoice = if let service {
        service.sourceServiceItemId.map(ServiceChoice.catalog) ?? .custom
    } else {
        .unassigned
    }
    let changingPriceOption = draft.serviceChoice != .custom
        && (draft.serviceChoice != originalChoice || draft.priceChoice != baseline.savedPriceChoice)
    if changingPriceOption, selectedOption == nil { throw RecordFormError(tr("请选择项目时长与价格")) }
    let amountCents = try requiredCents(draft.serviceAmount, label: tr("主要项目金额"))
    if changingPriceOption || amountCents != service?.amountCents { payload.mainServiceAmountCents = amountCents }
    if changingPriceOption, let selectedOption, let itemID = draft.serviceChoice.itemID {
        payload.serviceItemId = itemID
        payload.serviceDurationMinutes = selectedOption.durationMinutes
        payload.servicePriceOptionId = selectedOption.id
    } else if draft.serviceChoice == .custom {
        let duration = serviceDurationValue(draft.serviceDuration)
        if draft.serviceChoice != originalChoice || draft.serviceName != service?.name
            || draft.serviceShortName != service?.shortName || duration != service?.durationMinutes {
            guard let duration else { throw RecordFormError(tr("项目时长必须是 1 至 720 分钟的整数")) }
            payload.customService = CustomServiceInput(
                name: draft.serviceName.trimmingCharacters(in: .whitespacesAndNewlines),
                shortName: draft.serviceShortName.trimmingCharacters(in: .whitespacesAndNewlines),
                amountCents: amountCents,
                durationMinutes: duration,
            )
        }
    }
    let commission = draft.serviceCommission.trimmingCharacters(in: .whitespacesAndNewlines)
    if canManage, service != nil || !commission.isEmpty {
        let commissionBps = try percentToBps(draft.serviceCommission, label: tr("主要项目提成"))
        if commissionBps != service?.commissionBps { payload.mainServiceCommissionBps = commissionBps }
    }
}

private func addonInput(_ item: AddonDraft, canManage: Bool) throws(RecordFormError) -> AddonInput {
    let duration = item.durationMinutes.trimmingCharacters(in: .whitespacesAndNewlines)
    var commissionBps: Int?
    if canManage, !item.commissionPercent.isEmpty {
        commissionBps = try percentToBps(item.commissionPercent, label: tr("额外项目“%@”提成", MNStrings.catalogName(item.name)))
    }
    return try AddonInput(
        sourceItemId: item.isCustom ? nil : .value(item.sourceItemID),
        isCustom: item.isCustom,
        name: item.name.trimmingCharacters(in: .whitespacesAndNewlines),
        shortName: item.shortName.trimmingCharacters(in: .whitespacesAndNewlines),
        amountCents: requiredCents(item.amount, label: tr("额外项目“%@”金额", MNStrings.catalogName(item.name))),
        durationMinutes: duration.isEmpty ? .null : .value(Int(duration) ?? 0),
        commissionBps: commissionBps,
    )
}

private func discountInput(_ item: DiscountDraft) throws(RecordFormError) -> WorkRecordDiscountInput {
    let parsed: DiscountInput
    do {
        parsed = try parseDiscountInput(item.amount)
    } catch {
        throw RecordFormError(discountMessage(error))
    }
    return WorkRecordDiscountInput(
        sourceItemId: item.isCustom ? nil : .value(item.sourceItemID),
        isCustom: item.isCustom,
        name: item.name.trimmingCharacters(in: .whitespacesAndNewlines),
        amountCents: parsed.amountCents,
        rateBps: parsed.rateBps.map { .value($0) } ?? .null,
    )
}
