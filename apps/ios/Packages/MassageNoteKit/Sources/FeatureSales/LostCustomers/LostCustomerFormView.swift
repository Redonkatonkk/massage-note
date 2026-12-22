import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The lost customer sheet (design doc 6 `记跑客`, titled with the web's `记录跑客`): time, number of customers,
/// Walk-in, note; 删除 in place when editing; 保存 at the bottom (重试 after an unknown result). Reads state and
/// forwards actions only.
struct LostCustomerFormView: View {
    @Bindable var model: LostCustomerFormModel
    @FocusState private var focus: Field?

    private enum Field: Hashable {
        case count
        case note
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: MNSpace.item) {
                    fields
                    if model.isEditing {
                        deleteSection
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
                    PrimaryButton(model.isWriting ? tr("正在保存…") : tr("保存")) {
                        Task { await model.save() }
                    }
                    .disabled(!model.canSave)
                    .requiresNetwork()
                }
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
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(model.blocksInteractiveDismiss)
    }

    private var fields: some View {
        FormSection {
            LabeledField(tr("跑客时间")) {
                ClockTimePicker(label: tr("跑客时间"), time: $model.time)
            }
            LabeledField(tr("客人数"), error: model.count == nil ? tr("客人数必须是 1 到 999 的整数") : nil) {
                HStack(spacing: MNSpace.panel) {
                    TextField(
                        tr("客人数"),
                        text: Binding(get: { model.countText }, set: { model.setCountText($0) }),
                        prompt: Text(verbatim: "1"),
                    )
                    .keyboardType(.numberPad)
                    .monospacedDigit()
                    .focused($focus, equals: .count)
                    .inputChrome(isFocused: focus == .count, isInvalid: model.count == nil)
                    Stepper(
                        tr("客人数"),
                        value: Binding(get: { model.count ?? 1 }, set: { model.setCount($0) }),
                        in: LostCustomerFormModel.countRange,
                    )
                    .labelsHidden()
                }
            }
            Toggle(isOn: $model.isWalkIn) {
                Label {
                    Text(verbatim: "Walk-in")
                        .font(MNFont.body.weight(.medium))
                } icon: {
                    Image(systemName: "figure.walk")
                }
            }
            .frame(minHeight: MNSize.touch)
            LabeledField(tr("备注（可选）")) {
                TextField(
                    tr("备注（可选）"),
                    text: Binding(get: { model.note }, set: { model.setNote($0) }),
                    prompt: Text(tr("例如：等待时间太长")).foregroundStyle(MNColor.faint),
                    axis: .vertical,
                )
                .lineLimit(2 ... 6)
                .focused($focus, equals: .note)
                .padding(.vertical, MNSpace.item)
                .inputChrome(isFocused: focus == .note)
            }
        }
        .disabled(model.isLocked)
    }

    private var deleteSection: some View {
        FormSection {
            if model.isConfirmingDelete {
                Text(tr("确认删除这条跑客记录吗？"))
                    .font(MNFont.body)
                    .foregroundStyle(MNColor.text)
                HStack(spacing: MNSpace.panel) {
                    TextButton(tr("确认删除"), role: .destructive) {
                        Task { await model.confirmDelete() }
                    }
                    .requiresNetwork()
                    TextButton(tr("取消")) { model.cancelDelete() }
                }
            } else {
                TextButton(tr("删除"), role: .destructive) { model.beginDelete() }
                    .requiresNetwork()
            }
        }
        .disabled(model.isLocked)
        .sensoryFeedback(.warning, trigger: model.isConfirmingDelete) { _, isConfirming in isConfirming }
    }
}
