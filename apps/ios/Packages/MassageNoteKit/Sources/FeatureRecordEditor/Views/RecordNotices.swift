import MNDesignSystem
import MNStrings
import SwiftUI

/// The notes above the form: why it is read-only (`已日结`, `历史记录只读`) and a write whose result is unknown.
struct RecordNotices: View {
    let model: RecordFormModel

    var body: some View {
        if let message = model.readOnlyMessage {
            notice {
                if case .dayClosed = model.readOnlyReason {
                    StatusPill(tr("已日结"), tone: .neutral)
                }
                Text(message)
            }
        }
        if model.uncertainWrite != nil {
            notice {
                StatusPill(tr("未确认"), tone: .pending)
                Text(tr("网络不稳定，结果未确认"))
            }
        }
    }

    private func notice(@ViewBuilder content: () -> some View) -> some View {
        NoticeRow {
            AdaptiveStack(spacing: MNSpace.item) { content() }
        }
        .padding(.horizontal, MNSpace.tight)
        .background(MNColor.surface)
        .accessibilityElement(children: .combine)
    }
}
