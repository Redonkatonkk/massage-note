import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// `历史对话`: the store's conversations, newest first (`conversations()`); a tap opens one (`select`, then its
/// history) and closes the sheet. Read each time the sheet opens. The web's conversation `<select>` in
/// `store-ai-chat.tsx`, as a system sheet.
struct ConversationHistorySheet: View {
    let model: AssistantModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                LoadableView(model.conversations, retry: { await model.loadConversations() }) { conversations in
                    if conversations.isEmpty {
                        EmptyStateView(tr("还没有历史对话"))
                    } else {
                        Panel(separated: true) {
                            ForEach(conversations) { conversation in
                                row(conversation)
                            }
                        }
                    }
                }
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .navigationTitle(tr("历史对话"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("关闭")) { dismiss() }
                }
            }
            .task { await model.loadConversations() }
            .refreshable { await model.loadConversations() }
        }
    }

    private func row(_ conversation: AssistantConversation) -> some View {
        let label = ConversationLabel(conversation, timeZone: model.context.timeZone)
        let isCurrent = model.conversation.value?.id == conversation.id
        return Button {
            Task {
                if await model.selectConversation(conversation.id) { dismiss() }
            }
        } label: {
            ListRow(label.title, subtitle: label.kind) {
                if model.activity == .switching(conversationID: conversation.id) {
                    ProgressView().controlSize(.small)
                } else if isCurrent {
                    Image(systemName: "checkmark")
                        .font(MNFont.bodyStrong)
                        .foregroundStyle(MNColor.text)
                        .accessibilityLabel(Text(tr("当前对话")))
                }
            }
        }
        .buttonStyle(.mnRow)
        .disabled(!model.canSwitchConversation)
        .requiresNetwork()
        .accessibilityAddTraits(isCurrent ? .isSelected : [])
    }
}
