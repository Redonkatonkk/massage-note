import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// One turn: the user's message on the right, then the answer, the confirm card and a web-only flow.
/// Ported from the turn rendering of `apps/web/app/store-ai-chat.tsx`.
struct TurnView: View {
    let turn: AssistantTurn
    let model: AssistantModel

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            if !turn.text.isEmpty {
                UserBubble(text: turn.text, hasImage: turn.hasImage == true)
            }
            if hasAnswer {
                AnswerBubble(turn: turn, model: model)
            }
            if let preview = turn.preview {
                PreviewCard(preview: preview, model: model)
            }
            ForEach(turn.photoPreviews ?? []) { preview in
                PreviewCard(preview: preview, model: model)
            }
            if turn.workflow == .storeImport {
                Panel {
                    NoticeRow {
                        Text(tr("数据导入需要在网页版完成。"))
                    } trailing: {
                        Link(tr("打开网页版"), destination: model.webAssistantURL)
                            .font(MNFont.bodyStrong)
                            .foregroundStyle(MNColor.text)
                            .touchTarget()
                    }
                }
            }
        }
    }

    /// The web shows the assistant's side for an answer, an error, or a turn still processing or interrupted; a turn
    /// from another permission scope (no text, no answer) shows nothing.
    private var hasAnswer: Bool {
        turn.answer != nil || turn.error != nil || turn.outcome == .processing || turn.outcome == .interrupted
            || resultName != nil
    }

    private var resultName: String? {
        turn.result?["operation"]?.stringValue.flatMap { $0.isEmpty ? nil : AssistantActions.name($0) }
    }
}

/// The user's message: right-aligned on the raised gray, selectable.
struct UserBubble: View {
    let text: String
    var hasImage = false

    var body: some View {
        HStack(spacing: 0) {
            Spacer(minLength: MNSize.touch)
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                Text(text)
                if hasImage {
                    Label(tr("附有图片"), systemImage: "photo")
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                }
            }
                .font(MNFont.body)
                .foregroundStyle(MNColor.text)
                .textSelection(.enabled)
                .padding(.horizontal, MNSpace.panel)
                .padding(.vertical, MNSpace.inset)
                .background(MNColor.raised, in: .rect(cornerRadius: MNRadius.card))
                .accessibilityElement(children: .combine)
                .accessibilityLabel(Text(tr("你：%@", hasImage ? text + " · " + tr("附有图片") : text)))
        }
    }
}

/// The assistant's side of a turn in a white panel: the Markdown answer, or why there is none.
private struct AnswerBubble: View {
    let turn: AssistantTurn
    let model: AssistantModel

    var body: some View {
        Panel {
            VStack(alignment: .leading, spacing: MNSpace.item) {
                if let answer = turn.answer {
                    MarkdownText(markdown: answer, baseURL: model.siteURL)
                } else if turn.error != nil {
                    message(tr("本轮未能完成。请核对当前数据后重试。"))
                } else if turn.outcome == .processing {
                    AdaptiveStack(spacing: MNSpace.item) {
                        WorkingRow(text: tr("处理中…"))
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Button(tr("刷新")) { Task { await model.refresh() } }
                            .buttonStyle(.mnSecondary)
                            .disabled(model.conversation.isLoading)
                    }
                } else if turn.outcome == .interrupted {
                    message(tr("这次处理已中断。"))
                }
                if let operation = turn.result?["operation"]?.stringValue, !operation.isEmpty {
                    Text(AssistantActions.name(operation))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                }
            }
            .padding(MNSpace.panel)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(tr("AI 助手")))
    }

    private func message(_ text: String) -> some View {
        Text(text)
            .font(MNFont.body)
            .foregroundStyle(MNColor.muted)
    }
}
