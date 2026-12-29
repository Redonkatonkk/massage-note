import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The scrolling conversation: earlier turns on top (read when the top comes into view), the turns, the message
/// being sent, and the example prompts of an empty conversation. Starts at the bottom and keeps the bottom in place
/// when turns are added above.
struct ConversationView: View {
    let model: AssistantModel
    let useExample: (String) -> Void
    @State private var position = ScrollPosition(edge: .bottom)

    var body: some View {
        ScrollView {
            LoadableView(model.conversation, retry: { await model.load() }) { conversation in
                LazyVStack(alignment: .leading, spacing: MNSpace.panel) {
                    if conversation.nextBefore != nil {
                        EarlierTurnsRow(model: model)
                    }
                    if model.showsExamples {
                        ExamplePrompts(prompts: model.examples, onSelect: useExample)
                    }
                    ForEach(conversation.turns) { turn in
                        TurnView(turn: turn, model: model)
                    }
                    if let pending = model.pendingText {
                        UserBubble(text: pending, hasImage: model.pendingImage)
                        WorkingRow(text: tr("处理中…"))
                    }
                }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.vertical, MNSpace.panel)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom)
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await model.refresh() }
        .onChange(of: model.scrollToEndRequests) {
            withAnimation { position.scrollTo(edge: .bottom) }
        }
    }
}

/// `加载更早消息`: read on its own when it scrolls into view, or with the button.
private struct EarlierTurnsRow: View {
    let model: AssistantModel

    var body: some View {
        LoadableView(model.earlier, framed: false, retry: { await model.loadEarlier() }) { _ in
            if model.earlier.error == nil {
                Button(tr("加载更早消息")) { Task { await model.loadEarlier() } }
                    .buttonStyle(.mnText)
                    .frame(maxWidth: .infinity)
                    .disabled(model.earlier.isLoading)
            }
        }
        .task { await model.loadEarlier(automatic: true) }
    }
}

/// The example prompts of an empty conversation; a tap puts one into the composer.
private struct ExamplePrompts: View {
    let prompts: [String]
    let onSelect: (String) -> Void

    var body: some View {
        Panel(tr("可以这样问"), separated: true) {
            ForEach(prompts, id: \.self) { prompt in
                Button { onSelect(prompt) } label: {
                    ListRow(prompt) { Chevron() }
                }
                .buttonStyle(.mnRow)
            }
        }
    }
}

/// A spinner with a short status, under the message being sent or a turn being processed.
struct WorkingRow: View {
    let text: String

    var body: some View {
        HStack(spacing: MNSpace.item) {
            ProgressView().controlSize(.small)
            Text(text)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        }
        .accessibilityElement(children: .combine)
    }
}
