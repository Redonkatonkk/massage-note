import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// 礼物卡付款, pushed from 客人付款: the card's identity (four digits are a physical card's serial number, anything
/// else an online buyer's username, shown as typed) and its service and tip amounts. The server decides the type;
/// the App sends the text as typed.
struct GiftCardPaymentView: View {
    @Bindable var model: RecordFormModel

    var body: some View {
        ScrollView {
            FormSection {
                Toggle(tr("使用礼物卡付款"), isOn: $model.draft.usesGiftCard)
                    .font(MNFont.body.weight(.medium))
                    .frame(minHeight: MNSize.touch)
                if model.draft.usesGiftCard {
                    TextInputField(
                        label: tr("礼物卡序列号或用户名"),
                        text: Binding { model.draft.giftCardSerialNumber } set: { model.setGiftCardIdentity($0) },
                        hint: model.giftCardIdentityHint,
                    )
                    FieldGrid {
                        MoneyField(tr("礼物卡大费"), value: $model.draft.giftCardService, hint: tr("可填 0"))
                        MoneyField(tr("礼物卡小费"), value: $model.draft.giftCardTip, hint: tr("可填 0"))
                    }
                }
            }
            .disabled(!model.canEdit)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(MNColor.ground)
        .navigationTitle(tr("礼物卡付款"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// 接手分成, pushed from 客人付款: who receives a share of this record and how much (tech spec 9.6). Only saved
/// with a confirmed payment.
struct HandoffSplitView: View {
    @Bindable var model: RecordFormModel

    var body: some View {
        ScrollView {
            FormSection {
                Toggle(tr("接手分成"), isOn: $model.draft.usesHandoff)
                    .font(MNFont.body.weight(.medium))
                    .frame(minHeight: MNSize.touch)
                if model.draft.usesHandoff {
                    MenuField(
                        label: tr("分给谁"),
                        title: model.handoffRecipientName ?? tr("请选择收款员工"),
                        choices: model.handoffRecipientChoices,
                        selection: model.draft.handoffRecipient,
                        onSelect: { model.draft.handoffRecipient = $0 },
                    )
                    MoneyField(tr("分成实付金额（美元）"), value: $model.draft.handoffAmount)
                    Text(model.handoffNote)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                    if !model.willConfirmPayment {
                        Text(tr("确认客人付款后才可登记接手分成"))
                            .font(MNFont.label)
                            .foregroundStyle(MNColor.pendingText)
                    }
                }
            }
            .disabled(!model.canEdit)
        }
        .background(MNColor.ground)
        .navigationTitle(tr("接手分成"))
        .navigationBarTitleDisplayMode(.inline)
    }
}
