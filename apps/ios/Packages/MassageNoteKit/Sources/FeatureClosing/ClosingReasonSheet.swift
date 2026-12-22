import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The reason a forced closing or a reopened cash settlement needs (the web's required `decision.prompt`). A sheet
/// rather than an alert so the button stays disabled until a reason is typed, the reason survives a refused write,
/// and an unknown result is retried here with the same key.
struct ClosingReasonSheet: View {
    @Bindable var model: ClosingModel
    let prompt: ClosingReasonPrompt

    @FocusState private var isFocused: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    if case let .reopen(row) = prompt {
                        Text(row.displayName)
                            .font(MNFont.panelTitle)
                            .foregroundStyle(MNColor.text)
                    }
                    Text(message)
                        .font(MNFont.body)
                        .foregroundStyle(MNColor.muted)
                    LabeledField(tr("原因")) {
                        TextField(tr("原因"), text: $model.reason, prompt: Text(verbatim: ""), axis: .vertical)
                            .lineLimit(2 ... 6)
                            .focused($isFocused)
                            .padding(.vertical, MNSpace.item)
                            .inputChrome(isFocused: isFocused)
                            .disabled(model.isWriting || model.uncertainWrite != nil)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("取消")) { model.dismissReasonPrompt() }
                        .disabled(model.isWriting)
                }
            }
            .bottomActionBar(message: model.uncertainWrite == nil ? nil : tr("网络不稳定，结果未确认")) {
                if let pending = model.uncertainWrite {
                    PrimaryButton(model.isWriting ? tr("正在保存…") : tr("重试")) {
                        Task { await model.retry(pending) }
                    }
                    .disabled(model.isWriting)
                    .requiresNetwork()
                } else {
                    PrimaryButton(model.isWriting ? tr("正在保存…") : title) {
                        Task { await model.submitReason() }
                    }
                    .disabled(!model.canSubmitReason)
                    .requiresNetwork()
                }
            }
        }
        .offlineNotice()
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(model.isWriting)
        .onAppear { isFocused = true }
    }

    private var title: String {
        switch prompt {
        case .force: tr("强制日结")
        case .reopen: tr("取消已结现金")
        }
    }

    private var message: String {
        switch prompt {
        case .force: tr("强制日结会保留全部异常快照，请填写原因")
        case .reopen: tr("请填写取消结清原因")
        }
    }
}
