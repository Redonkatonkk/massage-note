import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// 折后应付金额, the answer of the sheet (the biggest number), then 现金＋刷卡 and the actual discount. Amounts show
/// cents: they are checked against what is collected to the cent.
struct GiftCardPayableSection: View {
    let model: GiftCardSaleFormModel

    var body: some View {
        FormSection {
            AdaptiveStack(alignment: .bottom, spacing: MNSpace.panel) {
                if let payable = model.payableCents {
                    LabeledValue(tr("折后应付金额"), value: Money.usdPrecise(payable), size: .answer)
                } else {
                    VStack(alignment: .leading, spacing: MNSpace.tight) {
                        Text(tr("折后应付金额"))
                            .font(MNFont.label.weight(.medium))
                            .foregroundStyle(MNColor.muted)
                        Text(tr("请先输入礼物卡总金额"))
                            .font(MNFont.body)
                            .foregroundStyle(MNColor.muted)
                    }
                    .accessibilityElement(children: .combine)
                }
                Spacer(minLength: 0)
                if model.paymentDiffers, (model.paymentTotalCents ?? 0) > 0 {
                    StatusPill(tr("实收与应付不一致"), tone: .pending)
                }
            }
            GiftCardValueLine(
                label: tr("现金＋刷卡"),
                value: model.paymentTotalCents.map(Money.usdPrecise) ?? tr("请检查付款金额"),
            )
            GiftCardValueLine(
                label: tr("实际折扣"),
                value: model.actualDiscount?.text(precise: true) ?? tr("填写面值和实收后自动计算"),
                isMuted: model.actualDiscount == nil,
            )
        }
    }
}

/// 删除记录 in place (design doc 4.6): the first tap shows the warning, the optional reason and 确认删除.
struct GiftCardDeleteSection: View {
    let model: GiftCardSaleFormModel

    var body: some View {
        FormSection {
            if model.isConfirmingDelete {
                Text(tr("确认删除这条礼物卡销售记录吗？店铺收入会同步更新。"))
                    .font(MNFont.body)
                    .foregroundStyle(MNColor.text)
                    .fixedSize(horizontal: false, vertical: true)
                LabeledField(tr("删除原因（可不填）")) {
                    TextField(
                        tr("删除原因（可不填）"),
                        text: Binding(get: { model.deleteReason }, set: { model.setDeleteReason($0) }),
                        prompt: Text(verbatim: ""),
                        axis: .vertical,
                    )
                    .lineLimit(1 ... 4)
                    .padding(.vertical, MNSpace.item)
                    .inputChrome()
                    .disabled(model.isLocked)
                }
                HStack(spacing: MNSpace.panel) {
                    TextButton(tr("确认删除"), role: .destructive) {
                        Task { await model.confirmDelete() }
                    }
                    .requiresNetwork()
                    TextButton(tr("取消")) { model.cancelDelete() }
                }
                .disabled(model.isLocked)
            } else {
                TextButton(tr("删除记录"), role: .destructive) { model.beginDelete() }
                    .requiresNetwork()
                    .disabled(model.isLocked)
            }
        }
        .sensoryFeedback(.warning, trigger: model.isConfirmingDelete) { _, isConfirming in isConfirming }
    }
}

/// After a 409: the sale as the server has it now, for the user to check, and 载入最新内容 to edit from it. Nothing is
/// merged into what was typed until the user asks.
struct GiftCardLatestCopySection: View {
    let latest: GiftCardSale
    let isDisabled: Bool
    let adopt: () -> Void

    var body: some View {
        FormSection(tr("已被其他设备修改")) {
            Text(tr("下面是最新内容，请核对后再修改。"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                GiftCardValueLine(label: tr("序列号 / 用户名"), value: latest.serialNumber)
                GiftCardValueLine(label: tr("礼物卡总金额"), value: Money.usdPrecise(latest.faceValueCents))
                GiftCardValueLine(label: tr("现金"), value: Money.usdPrecise(latest.cashCents))
                GiftCardValueLine(label: tr("刷卡"), value: Money.usdPrecise(latest.cardCents))
                GiftCardValueLine(label: tr("操作人"), value: latest.operator.displayName)
            }
            SecondaryButton(tr("载入最新内容"), action: adopt)
                .disabled(isDisabled)
        } accessory: {
            StatusPill(tr("已变化"), tone: .pending)
        }
    }
}

/// A label on the left and its value on the right, stacking at accessibility sizes.
struct GiftCardValueLine: View {
    let label: String
    let value: String
    var isMuted = false

    var body: some View {
        AdaptiveStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
            Text(label)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
            Spacer(minLength: 0)
            Text(value)
                .money()
                .font(isMuted ? MNFont.label : MNFont.bodyStrong)
                .foregroundStyle(isMuted ? MNColor.muted : MNColor.text)
                .multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .combine)
    }
}
