import Foundation
import MNCore
import MNModels
import MNSharedUI
import MNStrings

// What the form shows besides the fields. Amounts come from the server (折后应收, 已保存的大费工资) or are the
// user's own inputs added up (实收大费 and its difference from 折后应收, tech spec 9.6).

extension RecordFormModel {

    // MARK: - Header

    var employeeName: String {
        store.memberName(draft.employeeID) ?? store.memberName(record.employeeMembershipId) ?? ""
    }

    /// `Combo · Mei Lin`; `详细记工 · Mei Lin` for a new record; `占位 · Mei Lin` for a placeholder. A custom service's
    /// name stays as typed, as on the board chip (tech spec 11.3).
    var title: String {
        let subject = switch kind {
        case .placeholder, .newPlaceholder: tr("占位")
        case .detailed where isNew: tr("详细记工")
        case .detailed: record.serviceSnapshot.map { $0.isCustom ? $0.name : MNStrings.catalogName($0.name) } ?? tr("记工详情")
        }
        let name = employeeName
        return name.isEmpty ? subject : subject + " · " + name
    }

    /// The banner above a form that cannot be changed, or nil.
    var readOnlyMessage: String? {
        switch readOnlyReason {
        case .dayClosed where kind == .placeholder: tr("这个营业日已经日结，请先取消日结再删除占位。")
        case .dayClosed: tr("这个营业日已经日结，请先取消日结再保存。")
        case .history: tr("历史记录只读")
        case nil: nil
        }
    }

    /// The bottom bar has a button: delete, save, retry or 取消日结后修改.
    var hasBottomActions: Bool {
        canDelete || canSave || uncertainWrite != nil || canRequestCancelClosing
    }

    /// The delete button: `删除记录` / `删除占位`, then `确认删除` while armed.
    var deleteTitle: String {
        if isDeleteArmed { return tr("确认删除") }
        return kind == .placeholder ? tr("删除占位") : tr("删除记录")
    }

    // MARK: - Payment

    var willConfirmPayment: Bool {
        shouldConfirmPaymentOnSave(PaymentDraftText(status: record.status, draft: draft))
    }

    /// The status the record will have after saving (`保存后：已结账` / `保存后：待结账`), or, read-only, the one it has.
    var statusAfterSave: WorkRecordStatus {
        if readOnlyReason != nil || kind == .placeholder { return record.status }
        return willConfirmPayment ? .confirmed : .pendingPayment
    }

    /// The pill of 客人付款: `保存后：已结账` / `保存后：待结账` while editable, else the saved status.
    var statusText: String {
        let confirmed = statusAfterSave == .confirmed
        if readOnlyReason != nil || kind == .placeholder { return confirmed ? tr("已结账") : tr("待结账") }
        return confirmed ? tr("保存后：已结账") : tr("保存后：待结账")
    }

    var statusIsConfirmed: Bool {
        statusAfterSave == .confirmed
    }

    /// 折后应收 as shown: the saved amount, or `未填写`.
    var dueText: String {
        dueCents.map(Money.usdPrecise) ?? tr("未填写")
    }

    /// Under 折后应收: `保存后计算` for a new record, `保存后更新` once the form changed what it depends on.
    var dueNote: String? {
        if isNew { return tr("保存后计算") }
        return dueCents != nil && isDueOutdated ? tr("保存后更新") : nil
    }

    /// 实收大费 as shown: the service amounts typed, or `未填写`.
    var collectedText: String {
        collectedServiceCents.map(Money.usdPrecise) ?? tr("未填写")
    }

    /// 折后应收: the server's discounted fee of the saved record; nil for a new record or one without a service.
    var dueCents: Cents? {
        guard !isNew, record.serviceSnapshot != nil else { return nil }
        return record.discountedFeePerformanceCents
    }

    /// The saved 折后应收 no longer matches the form: the service, price, add-ons, discounts or anything the
    /// automatic discounts depend on changed. The server recalculates on save.
    var isDueOutdated: Bool {
        let now = draft
        let then = initialDraft
        return now.serviceChoice != then.serviceChoice || now.priceChoice != then.priceChoice
            || now.serviceAmount != then.serviceAmount || now.serviceDuration != then.serviceDuration
            || now.addons.map(\.signature) != then.addons.map(\.signature)
            || now.discounts.map(\.signature) != then.discounts.map(\.signature)
            || now.automaticDiscountSuppressed != then.automaticDiscountSuppressed
            || now.isHighlighted != then.isHighlighted || now.start.date != then.start.date
    }

    /// 实收大费: cash, card and (when used) gift card service fees as typed; nil while none is filled in.
    var collectedServiceCents: Cents? {
        guard draft.cashService != nil || draft.cardService != nil || draft.usesGiftCard else { return nil }
        return (draft.cashService ?? 0) + (draft.cardService ?? 0) + (draft.usesGiftCard ? draft.giftCardService ?? 0 : 0)
    }

    /// 实收 − 折后应收 when saving confirms the payment and the saved 折后应收 still applies; nil when equal or
    /// unknown. Saving is allowed either way (tech spec 9.6); the server stores its own difference.
    var paymentDifferenceCents: Cents? {
        guard willConfirmPayment, !isDueOutdated, let due = dueCents, let paid = collectedServiceCents, paid != due else {
            return nil
        }
        return paid - due
    }

    var paymentDifferenceText: String? {
        guard let difference = paymentDifferenceCents else { return nil }
        return difference > 0
            ? tr("实收比折后应收多 %@", Money.usdPrecise(difference))
            : tr("实收比折后应收少 %@", Money.usdPrecise(-difference))
    }

    // MARK: - Gift card and handoff

    var giftCardIdentity: GiftCardIdentity {
        GiftCardIdentity(draft.giftCardSerialNumber)
    }

    /// The 礼物卡付款 row's value: `未使用`, or the card and its amounts.
    var giftCardSummary: String {
        guard draft.usesGiftCard else { return tr("未使用") }
        let total = (draft.giftCardService ?? 0) + (draft.giftCardTip ?? 0)
        let card = switch giftCardIdentity {
        case .empty: tr("未填写")
        case let .serialNumber(serial): "#" + serial
        case let .username(name): name
        }
        return card + " · " + Money.usdPrecise(total)
    }

    /// Under the identity field, live: the rule while it is blank, then what the text was recognized as.
    var giftCardIdentityHint: String {
        switch giftCardIdentity {
        case .empty: tr("四位数字自动识别为序列号，其他内容识别为用户名。")
        case .serialNumber: tr("识别为实体卡序列号")
        case .username: tr("识别为网上卖卡的用户名")
        }
    }

    /// The identity as typed, cut at the server's 120 characters (web `maxLength`).
    func setGiftCardIdentity(_ text: String) {
        draft.giftCardSerialNumber = text.limited(toUTF16: 120)
    }

    /// Who may receive the split, with the saved recipient kept when they left the list (`已保存的收款员工`).
    var handoffRecipientChoices: [MenuChoice<String>] {
        var choices = handoffRecipients.map { MenuChoice(value: $0.id, title: $0.displayName) }
        if let saved = record.handoffRecipientMembershipId, saved != draft.employeeID, !choices.contains(where: { $0.value == saved }) {
            choices.insert(MenuChoice(value: saved, title: tr("已保存的收款员工")), at: 0)
        }
        return choices
    }

    /// Members who can receive a split: active service providers other than the record's employee, plus the saved
    /// recipient.
    var handoffRecipients: [StoreMember] {
        store.members.filter { member in
            member.id != draft.employeeID
                && ((member.status == "ACTIVE" && member.isServiceProvider) || member.id == record.handoffRecipientMembershipId)
        }
    }

    var handoffRecipientName: String? {
        guard !draft.handoffRecipient.isEmpty, draft.handoffRecipient != draft.employeeID else { return nil }
        return store.memberName(draft.handoffRecipient)
            ?? (draft.handoffRecipient == record.handoffRecipientMembershipId ? tr("已保存的收款员工") : nil)
    }

    /// The 接手分成 row's value: `无`, or who gets how much.
    var handoffSummary: String {
        guard draft.usesHandoff else { return tr("无") }
        let amount = draft.handoffAmount.map(Money.usdPrecise) ?? tr("未填写")
        return (handoffRecipientName ?? tr("请选择收款员工")) + " · " + amount
    }

    /// Where the split is paid from (web `handoffFromDrawer`): the drawer when the payer is an owner or manager.
    var handoffNote: String {
        let fromDrawer = if draft.employeeID == record.employeeMembershipId, let saved = record.handoffFromDrawer {
            saved
        } else {
            store.member(draft.employeeID)?.role.canManage ?? false
        }
        return fromDrawer ? tr("实付后扣店内现金余额及实付日总收入") : tr("实付后扣本单员工现金收入")
    }

    // MARK: - Service

    var serviceChoices: [MenuChoice<ServiceChoice>] {
        var choices: [MenuChoice<ServiceChoice>] = []
        if record.serviceSnapshot == nil { choices.append(MenuChoice(value: .unassigned, title: tr("暂不选择项目"))) }
        if let itemID = draft.serviceChoice.itemID, store.catalog.activeService(itemID) == nil {
            let name = record.serviceSnapshot.map { MNStrings.catalogName($0.name) } ?? tr("历史项目")
            choices.append(MenuChoice(value: .catalog(itemID), title: tr("%@（历史项目）", name)))
        }
        choices += store.catalog.activeServices.map { MenuChoice(value: .catalog($0.id), title: MNStrings.catalogName($0.fullName)) }
        choices.append(MenuChoice(value: .custom, title: tr("自定义项目")))
        return choices
    }

    var serviceChoiceTitle: String {
        serviceChoices.first { $0.value == draft.serviceChoice }?.title ?? tr("暂不选择项目")
    }

    var priceChoices: [MenuChoice<String>] {
        var choices: [MenuChoice<String>] = []
        if let historical = historicalPriceChoice, let service = baseline.record.serviceSnapshot {
            let label = priceLabel(
                minutes: service.durationMinutes,
                cents: service.catalogPriceCents ?? service.amountCents,
                optionLabel: service.priceOptionLabel,
            )
            choices.append(MenuChoice(value: historical, title: tr("%@（历史档位）", label)))
        }
        choices += (selectedCatalogService?.priceOptions ?? []).map { option in
            MenuChoice(
                value: option.id,
                title: priceLabel(minutes: option.durationMinutes, cents: option.priceCents, optionLabel: option.priceOptionLabel),
            )
        }
        return choices
    }

    /// The 时长 field: the chosen option, or `请选择时长与价格`.
    var priceChoiceTitle: String {
        if selectedOption != nil || (historicalPriceChoice != nil && historicalPriceChoice == draft.priceChoice) {
            return priceChoices.first { $0.value == draft.priceChoice }?.title ?? tr("请选择时长与价格")
        }
        return tr("请选择时长与价格")
    }

    private func priceLabel(minutes: Int, cents: Cents, optionLabel: String?) -> String {
        var parts = [tr("%d 分钟", minutes), Money.usdPrecise(cents)]
        if let optionLabel, !optionLabel.isEmpty { parts.append(optionLabel) }
        return parts.joined(separator: " · ")
    }

    /// The line under the service fields: list price, saved wage (`已保存的大费工资`, not for a new record) and
    /// `保存后更新` while the form has unsaved changes. The App never computes a wage (tech spec 9.6).
    var serviceSummary: String? {
        var parts: [String] = []
        if let listPrice = selectedOption?.priceCents
            ??
            (draft.priceChoice == historicalPriceChoice ? baseline.record.serviceSnapshot
                .map { $0.catalogPriceCents ?? $0.amountCents } : nil) {
            parts.append(tr("原价 %@", Money.usdPrecise(listPrice)))
        }
        if !isNew {
            let wage = record.serviceSnapshot == nil ? tr("未填写") : Money.usdPrecise(record.totalLargeFeeWageCents)
            parts.append(tr("已保存的大费工资 %@", wage))
            if hasChanges { parts.append(tr("保存后更新")) }
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Who may own the record: active service providers, plus the current employee.
    var employeeChoices: [MenuChoice<String>] {
        var choices = store.members.filter { $0.status == "ACTIVE" && $0.isServiceProvider }
            .map { MenuChoice(value: $0.id, title: $0.displayName) }
        if !choices.contains(where: { $0.value == draft.employeeID }) {
            choices.insert(MenuChoice(value: draft.employeeID, title: employeeName), at: 0)
        }
        return choices
    }

    var addonChoices: [MenuChoice<String>] {
        store.catalog.activeAddons.map { MenuChoice(value: $0.id, title: MNStrings.catalogName($0.name)) }
            + [MenuChoice(value: customItemID, title: tr("自定义额外项目"))]
    }

    var discountChoices: [MenuChoice<String>] {
        store.catalog.activeDiscounts.map { MenuChoice(value: $0.id, title: MNStrings.catalogName($0.name)) }
            + [MenuChoice(value: customItemID, title: tr("自定义折扣"))]
    }

    func choiceTitle(_ choices: [MenuChoice<String>], _ value: String, fallback: String) -> String {
        choices.first { $0.value == value }?.title ?? MNStrings.catalogName(fallback)
    }

    // MARK: - Time

    /// `结束 1:35 PM`, or nil without an end.
    var endTimeText: String? {
        draft.end.map { tr("结束 %@", $0.time.display) }
    }

    var timeProblem: String? {
        StoreTime.recordTimeProblem(start: draft.start, end: draft.end).map(recordTimeMessage)
    }

    // MARK: - Discounts

    /// The saved automatic discounts (`项目时长自动折扣`, `周一至周四自动折扣`); the server recomputes them on save.
    var automaticDiscounts: [DiscountSnapshot] {
        record.discountSnapshots.filter(\.isAutomatic)
    }

    /// Saving may add an automatic discount the saved record does not show: the record is new, or the form changed what
    /// the discounts depend on, and the weekday or the service has a rule. The App calculates no amount and does not
    /// check the weekday rule's threshold (tech spec 4.6), so the save can still end without a discount.
    var mayGetAutomaticDiscount: Bool {
        guard isNew || isDueOutdated, draft.serviceChoice != .unassigned, !draft.automaticDiscountSuppressed,
              automaticDiscounts.isEmpty
        else { return false }
        return hasWeekdayDiscountRule || hasServiceDiscountRule
    }

    /// `周一至周四自动折扣`: switched on in the store, for a start on Monday to Thursday, never for a highlighted record.
    private var hasWeekdayDiscountRule: Bool {
        store.mondayThursdayAutoDiscountEnabled && !draft.isHighlighted && draft.start.date.weekdayIndex <= 3
    }

    /// `项目时长自动折扣`: the rule of the chosen price option. A service and option left as saved keep the rule saved
    /// with them, whatever the catalog says now (web `serviceDiscountRule`).
    private var hasServiceDiscountRule: Bool {
        let amountCents: Cents?
        let rateBps: Int?
        if let saved = baseline.record.serviceSnapshot, saved.sourceServiceItemId == draft.serviceChoice.itemID,
           draft.priceChoice == baseline.savedPriceChoice {
            (amountCents, rateBps) = (saved.automaticDiscountAmountCents, saved.automaticDiscountRateBps)
        } else {
            (amountCents, rateBps) = (selectedOption?.automaticDiscountAmountCents, selectedOption?.automaticDiscountRateBps)
        }
        return (amountCents ?? 0) > 0 || (rateBps ?? 0) > 0
    }

    /// `本单没有折扣`: no discount in the form, none saved, none removed and none that saving may add.
    var showsNoDiscountsNote: Bool {
        draft.discounts.isEmpty && automaticDiscounts.isEmpty && !draft.automaticDiscountSuppressed && !mayGetAutomaticDiscount
    }

    var showsHighlightedWeekdayNote: Bool {
        draft.isHighlighted && !draft.automaticDiscountSuppressed && store.mondayThursdayAutoDiscountEnabled
    }

    var showsPercentNote: Bool {
        draft.discounts.contains { $0.amount.trimmingCharacters(in: .whitespaces).hasSuffix("%") }
    }
}
