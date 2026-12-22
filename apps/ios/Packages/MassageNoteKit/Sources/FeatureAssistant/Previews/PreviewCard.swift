import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The confirm card under a turn (tech spec 9.12): what the action will do, `确认执行` and `放弃` while it is
/// pending, and the name to type for a store deletion. Expired, executed or cancelled cards are gray, without
/// buttons. Ported from `StoreChangeCard` (`store-ai-chat.tsx`) and `AiPreviewCard` (`ai-preview-card.tsx`).
struct PreviewCard: View {
    let preview: AssistantPreview
    let model: AssistantModel

    var body: some View {
        // Drawn again at `expiresAt`, when a pending card turns gray (no polling).
        TimelineView(.explicit([preview.expiresAt])) { _ in
            card
        }
        .task(id: preview.previewId) { await model.readReferences(of: preview) }
    }

    private var card: some View {
        let content = PreviewContent(preview, context: model.previewContext(for: preview))
        let phase = model.phase(of: preview)
        return Panel(separated: true) {
            header(content, phase: phase)
            if !content.rows.isEmpty {
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    ForEach(Array(content.rows.enumerated()), id: \.offset) { _, row in
                        PreviewFieldRow(row: row, isMuted: !phase.isActionable)
                    }
                }
                .padding(.vertical, MNSpace.item)
            }
            ForEach(content.warnings, id: \.self) { warning in
                NoticeRow { Text(warning).foregroundStyle(MNColor.pendingText) }
            }
            if phase.isActionable, model.uncertainResolution(of: preview.previewId) != nil {
                NoticeRow {
                    Text(tr("网络不稳定，结果未确认")).foregroundStyle(MNColor.pendingText)
                } trailing: {
                    TextButton(tr("重试")) { Task { await model.retryResolution(previewID: preview.previewId) } }
                        .disabled(!model.canResolve(preview))
                        .requiresNetwork()
                }
            }
            if phase.isActionable {
                actions(content)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(content.title))
    }

    private func header(_ content: PreviewContent, phase: PreviewPhase) -> some View {
        AdaptiveStack(alignment: .top, spacing: MNSpace.item) {
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                Text(content.title)
                    .font(MNFont.panelTitle)
                    .foregroundStyle(phase.isActionable ? MNColor.text : MNColor.muted)
                if let subtitle = content.subtitle {
                    Text(subtitle)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                }
                if phase.isActionable {
                    let time = StoreTime.display(preview.expiresAt, timeZone: model.context.timeZone)
                    Text(content.isWorkRecord ? tr("预览将在 %@ 过期", time) : tr("到期时间 %@", time))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .money()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            StatusPill(phase.text(isWorkRecord: content.isWorkRecord), tone: phase.tone)
        }
        .padding(MNSpace.panel)
    }

    private func actions(_ content: PreviewContent) -> some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            if let required = content.confirmName {
                LabeledField(tr("输入店铺名称以确认")) {
                    TextField(tr("输入店铺名称以确认"), text: confirmName, prompt: Text(verbatim: required))
                        .font(MNFont.input)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .inputChrome()
                }
            }
            HStack(spacing: MNSpace.panel) {
                Button(tr("放弃")) { Task { await model.cancel(previewID: preview.previewId) } }
                    .buttonStyle(.mnText)
                    .disabled(!model.canResolve(preview))
                    .requiresNetwork()
                Spacer(minLength: 0)
                confirmButton(isDangerous: content.isDangerous)
            }
        }
        .padding(.horizontal, MNSpace.panel)
        .padding(.vertical, MNSpace.item)
    }

    private func confirmButton(isDangerous: Bool) -> some View {
        let enabled = model.canResolve(preview) && model.confirmNameMatches(preview)
        let isRunning = model.activity == .resolving(previewID: preview.previewId)
        return Button { Task { await model.confirm(previewID: preview.previewId) } } label: {
            HStack(spacing: MNSpace.label) {
                if isRunning { ProgressView().controlSize(.mini) }
                Text(tr("确认执行"))
                    .foregroundStyle(enabled && isDangerous ? MNColor.negative : enabled ? MNColor.text : MNColor.muted)
            }
        }
        .buttonStyle(.mnSecondary)
        .disabled(!enabled)
        .requiresNetwork()
    }

    private var confirmName: Binding<String> {
        Binding(
            get: { model.confirmNames[preview.previewId, default: ""] },
            set: { model.confirmNames[preview.previewId] = $0 },
        )
    }
}

/// A label and its value (`<dt>` / `<dd>`), the value right-aligned and wrapping.
private struct PreviewFieldRow: View {
    let row: PreviewRow
    let isMuted: Bool

    var body: some View {
        AdaptiveStack(alignment: .firstTextBaseline, spacing: MNSpace.panel) {
            Text(row.label)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
            Text(row.value)
                .font(MNFont.body)
                .foregroundStyle(isMuted ? MNColor.muted : MNColor.text)
                .money()
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .textSelection(.enabled)
        }
        .padding(.horizontal, MNSpace.panel)
        .accessibilityElement(children: .combine)
    }
}

extension PreviewPhase {
    /// Waiting states in the pending colors, a carried-out action positive, the rest neutral gray.
    var tone: StatusPill.Tone {
        switch self {
        case .pending, .executing: .pending
        case .saved: .positive
        case .cancelled, .expired, .other: .neutral
        }
    }
}
