import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The sale sheet: the server's latest copy after a 409, identity, amounts, the payable preview, deletion when
/// editing, and one ink button at the bottom (保存卖卡记录, or 重试 after an unknown result). Reads state and forwards
/// actions only.
struct GiftCardSaleFormView: View {
    @Bindable var model: GiftCardSaleFormModel

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: MNSpace.item) {
                    if let latest = model.latestCopy {
                        GiftCardLatestCopySection(latest: latest, isDisabled: model.isWriting) { model.adoptLatest() }
                    }
                    GiftCardIdentitySection(model: model)
                    GiftCardAmountSection(model: model)
                    GiftCardPayableSection(model: model)
                    if model.isEditing {
                        GiftCardDeleteSection(model: model)
                    }
                }
                .padding(.bottom, MNSpace.panel)
            }
            .background(MNColor.ground)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(model.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("取消")) { model.requestClose() }
                        .disabled(model.isWriting)
                }
            }
            .bottomActionBar(message: model.uncertainWrite == nil ? nil : tr("网络不稳定，结果未确认")) {
                if model.uncertainWrite != nil {
                    PrimaryButton(model.isWriting ? tr("正在保存…") : tr("重试")) {
                        Task { await model.retry() }
                    }
                    .disabled(model.isWriting)
                    .requiresNetwork()
                } else {
                    PrimaryButton(model.isWriting ? tr("正在保存…") : tr("保存卖卡记录")) {
                        Task { await model.save() }
                    }
                    .disabled(model.isLocked)
                    .requiresNetwork()
                }
            }
            .alert(tr("实际收款与折后应付金额不一致，是否按实际收款保存？"), isPresented: $model.isConfirmingMismatch) {
                Button(tr("保存")) {
                    Task { await model.confirmMismatch() }
                }
                .requiresNetwork()
                Button(tr("取消"), role: .cancel) {}
            }
            .closeQuestions(
                isConfirmingDiscard: $model.isConfirmingDiscard,
                isConfirmingUnconfirmedClose: $model.isConfirmingUnconfirmedClose,
                discard: model.close,
                retry: model.retry,
                close: model.close,
            )
        }
        .offlineNotice()
        .interactiveDismissDisabled(model.blocksInteractiveDismiss)
    }
}

/// The identity field (web `GiftCardIdentityField`): one text field for a serial number or a username, what it is
/// recognized as right below it, and for a new sale the note about the suggested number.
struct GiftCardIdentitySection: View {
    let model: GiftCardSaleFormModel
    @FocusState private var isFocused: Bool

    var body: some View {
        FormSection {
            LabeledField(tr("礼物卡序列号或用户名"), error: model.errors[.identity]) {
                TextField(
                    tr("礼物卡序列号或用户名"),
                    text: Binding(get: { model.identity }, set: { model.setIdentity($0) }),
                    prompt: Text(verbatim: ""),
                )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .monospacedDigit()
                .focused($isFocused)
                .inputChrome(isFocused: isFocused, isInvalid: model.errors[.identity] != nil)
                .disabled(model.isLocked)
            }
            AdaptiveStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
                switch model.recognition {
                case .serialNumber:
                    StatusPill(tr("序列号"), tone: .neutral)
                case .username:
                    StatusPill(tr("网上卖卡 · 用户名"), tone: .neutral)
                case .empty:
                    EmptyView()
                }
                Text(tr("四位数字自动识别为序列号，其他内容识别为用户名。"))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let note = model.suggestionNote {
                Text(note)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// Face value with the automatic discount under it, cash and card received, and the operator.
struct GiftCardAmountSection: View {
    @Bindable var model: GiftCardSaleFormModel

    var body: some View {
        FormSection {
            MoneyField(tr("礼物卡总金额"), value: $model.faceValue, error: model.errors[.faceValue])
                .disabled(model.isLocked)
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                AdaptiveStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
                    Text(tr("自动折扣"))
                        .font(MNFont.label.weight(.medium))
                        .foregroundStyle(MNColor.muted)
                    Spacer(minLength: 0)
                    Text(model.discountText)
                        .font(MNFont.bodyStrong)
                        .foregroundStyle(MNColor.text)
                        .money()
                }
                if let hint = model.discountHint {
                    Text(hint)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .money()
                }
            }
            .accessibilityElement(children: .combine)
            SectionHeader(tr("实收"))
            FieldGrid {
                MoneyField(tr("现金"), value: $model.cash)
                MoneyField(tr("刷卡"), value: $model.card)
            }
            .disabled(model.isLocked)
            if let error = model.errors[.payment] {
                Text(error)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.negative)
            }
            GiftCardOperatorPicker(model: model)
        }
    }
}

/// 操作人: the store's active members, the current member chosen by default.
struct GiftCardOperatorPicker: View {
    let model: GiftCardSaleFormModel

    var body: some View {
        MenuField(
            label: tr("操作人"),
            title: model.operators.first { $0.id == model.operatorID }?.name ?? tr("请选择员工"),
            choices: model.operators.map { MenuChoice(value: $0.id, title: $0.name) },
            selection: model.operatorID,
            error: model.errors[.operatorID],
            onSelect: { model.operatorID = $0 },
        )
        .disabled(model.isLocked)
    }
}
