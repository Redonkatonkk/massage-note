import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// One add-on line: catalog choice or custom name, amount, extra minutes (which move the end time), the commission
/// for owners and managers, and 移除.
struct AddonLineView: View {
    let model: RecordFormModel
    @Binding var addon: AddonDraft

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            AdaptiveStack(alignment: .bottom, spacing: MNSpace.item) {
                MenuField(
                    label: tr("额外项目"),
                    title: model.choiceTitle(model.addonChoices, addon.sourceItemID, fallback: addon.name),
                    choices: model.addonChoices,
                    selection: addon.sourceItemID,
                    onSelect: { model.selectAddon(addon.key, sourceItemID: $0) },
                )
                TextButton(tr("移除"), role: .destructive) { model.removeAddon(addon.key) }
            }
            if addon.isCustom {
                TextInputField(
                    label: tr("额外项目名称"),
                    text: Binding { addon.name } set: { model.renameCustomAddon(addon.key, $0) },
                    prompt: tr("额外项目名称"),
                )
            }
            FieldGrid {
                MoneyField(tr("金额（美元）"), value: $addon.amount)
                TextInputField(
                    label: tr("加时（分钟）"),
                    text: Binding { addon.durationMinutes } set: { model.changeAddonDuration(addon.key, digitsOnly($0)) },
                    keyboard: .numberPad,
                )
            }
            if model.store.canManage {
                TextInputField(
                    label: tr("提成（%）"),
                    text: $addon.commissionPercent,
                    prompt: tr("按规则"),
                    keyboard: .decimalPad,
                    unit: "%",
                )
            }
        }
    }
}

/// One discount line: catalog choice or custom name and the amount, `10` (dollars) or `10%` (tech spec 9.6).
struct DiscountLineView: View {
    let model: RecordFormModel
    @Binding var discount: DiscountDraft

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            AdaptiveStack(alignment: .bottom, spacing: MNSpace.item) {
                MenuField(
                    label: tr("折扣项目"),
                    title: model.choiceTitle(model.discountChoices, discount.sourceItemID, fallback: discount.name),
                    choices: model.discountChoices,
                    selection: discount.sourceItemID,
                    onSelect: { model.selectDiscount(discount.key, sourceItemID: $0) },
                )
                TextButton(tr("移除"), role: .destructive) { model.removeDiscount(discount.key) }
            }
            if discount.isCustom {
                TextInputField(
                    label: tr("折扣名称"),
                    text: Binding { discount.name } set: { model.renameCustomDiscount(discount.key, $0) },
                )
            }
            TextInputField(
                label: tr("折扣金额或百分比"),
                text: $discount.amount,
                prompt: tr("例如 10 或 10%"),
                error: discount.amount.isEmpty ? nil : discountProblem(discount.amount),
                keyboard: .numbersAndPunctuation,
            )
        }
    }
}
