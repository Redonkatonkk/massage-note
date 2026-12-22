import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// 客人付款 (design doc 5.3 item 1): the pill with the status after saving, 折后应收 and the answer number 实收大费,
/// the four card and cash amounts, the difference when they do not match, and the rows that open 礼物卡付款 and
/// 接手分成.
struct RecordPaymentSection: View {
    @Bindable var model: RecordFormModel
    var focus: FocusState<RecordFormField?>.Binding

    var body: some View {
        FormSection(tr("客人付款")) {
            amounts
            FieldGrid {
                MoneyField(tr("刷卡大费"), value: $model.draft.cardService)
                    .focused(focus, equals: .cardService)
                MoneyField(tr("现金大费"), value: $model.draft.cashService)
            }
            FieldGrid {
                MoneyField(tr("刷卡小费"), value: $model.draft.cardTip)
                MoneyField(tr("现金小费"), value: $model.draft.cashTip)
            }
            if let difference = model.paymentDifferenceText {
                Text(difference)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.negative)
                    .money()
            }
            VStack(spacing: 0) {
                Hairline()
                NavigationLink(value: RecordFormPage.giftCard) {
                    DisclosureRow(title: tr("礼物卡付款"), value: model.giftCardSummary, isMuted: !model.draft.usesGiftCard)
                }
                .buttonStyle(.mnRow)
                Hairline()
                NavigationLink(value: RecordFormPage.handoff) {
                    DisclosureRow(title: tr("接手分成"), value: model.handoffSummary, isMuted: !model.draft.usesHandoff)
                }
                .buttonStyle(.mnRow)
            }
            .padding(.horizontal, -MNSpace.panel)
        } accessory: {
            StatusPill(model.statusText, tone: model.statusIsConfirmed ? .positive : .pending)
        }
    }

    /// 折后应收 on the left, 实收大费 (the screen's answer) on the right.
    private var amounts: some View {
        AdaptiveStack(alignment: .bottom, spacing: MNSpace.panel) {
            VStack(alignment: .leading, spacing: 0) {
                LabeledValue(tr("折后应收"), value: model.dueText)
                if let note = model.dueNote {
                    Text(note).font(MNFont.label).foregroundStyle(MNColor.muted)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            LabeledValue(tr("实收大费"), value: model.collectedText, size: .answer, alignment: .trailing)
        }
    }
}
