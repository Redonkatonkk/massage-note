import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// 额外项目、折扣、备注 (design doc 5.3 item 3). Each list has 添加 in its header; a line can be removed. The saved
/// automatic discounts are listed with 移除自动折扣; the server recalculates them on save. Before the first save, or
/// after a change that may bring one, a line says so in their place, with the same button.
struct RecordAdjustmentsSection: View {
    @Bindable var model: RecordFormModel

    var body: some View {
        FormSection {
            SectionHeader(tr("额外项目")) {
                TextButton(tr("添加")) { model.addAddon() }
            }
            if model.draft.addons.isEmpty {
                note(tr("本单没有额外项目"))
            }
            ForEach($model.draft.addons) { $addon in
                AddonLineView(model: model, addon: $addon)
            }
            Hairline()
            SectionHeader(tr("折扣")) {
                TextButton(tr("添加")) { model.addDiscount() }
            }
            automaticDiscounts
            if model.showsHighlightedWeekdayNote {
                note(tr("高亮记工不应用周一至周四自动折扣。"))
            }
            if model.showsPercentNote {
                note(tr("百分比按大费与加项合计计算。"))
            }
            if model.showsNoDiscountsNote {
                note(tr("本单没有折扣"))
            }
            ForEach($model.draft.discounts) { $discount in
                DiscountLineView(model: model, discount: $discount)
            }
            Hairline()
            LabeledField(tr("备注")) {
                TextField(
                    tr("备注"),
                    text: Binding { model.draft.note } set: { model.setNote($0) },
                    prompt: Text(tr("可不填")).foregroundStyle(MNColor.faint),
                    axis: .vertical,
                )
                .lineLimit(3 ... 8)
                .padding(.vertical, MNSpace.inset)
                .inputChrome()
            }
        }
    }

    /// The saved automatic discounts, the line that saving calculates them, or the note that they were removed with
    /// 恢复自动折扣.
    @ViewBuilder private var automaticDiscounts: some View {
        if model.draft.automaticDiscountSuppressed {
            AdaptiveStack(spacing: MNSpace.item) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(tr("本单已手动移除自动折扣")).font(MNFont.body.weight(.medium))
                    Text(tr("仅停用本单的自动折扣。")).font(MNFont.label).foregroundStyle(MNColor.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                SecondaryButton(tr("恢复自动折扣")) { model.restoreAutomaticDiscount() }
            }
        } else if !model.automaticDiscounts.isEmpty {
            AdaptiveStack(alignment: .top, spacing: MNSpace.item) {
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    ForEach(model.automaticDiscounts) { discount in
                        HStack(spacing: MNSpace.item) {
                            Text(MNStrings.catalogName(discount.name))
                                .font(MNFont.body.weight(.medium))
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Text(verbatim: "−" + Money.usdPrecise(discount.amountCents))
                                .font(MNFont.body)
                                .money()
                        }
                        .accessibilityElement(children: .combine)
                    }
                    if model.isDueOutdated {
                        Text(tr("保存后更新")).font(MNFont.label).foregroundStyle(MNColor.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                removeAutomaticDiscount
            }
        } else if model.mayGetAutomaticDiscount {
            AdaptiveStack(spacing: MNSpace.item) {
                note(tr("保存时会按店铺规则计算自动折扣"))
                removeAutomaticDiscount
            }
        }
    }

    private var removeAutomaticDiscount: some View {
        TextButton(tr("移除自动折扣"), role: .destructive) { model.removeAutomaticDiscount() }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(MNFont.label)
            .foregroundStyle(MNColor.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
