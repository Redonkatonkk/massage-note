import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The fixed bottom action (tech spec 9.9 table): 日结; or 日结 disabled with the reason above and 强制日结 beside
/// it; or 取消日结 on a closed day.
struct ClosingBottomBar: View {
    let action: ClosingPageAction
    let closing: ActiveClosingSummary?
    let isWriting: Bool
    let onClose: () -> Void
    let onForce: () -> Void
    let onCancel: () -> Void

    var body: some View {
        BottomActionBar(message: message) {
            switch action {
            case .close, .closeConfirmingCash:
                PrimaryButton(tr("日结"), action: onClose)
                    .disabled(isWriting)
                    .requiresNetwork()
            case .blocked:
                TextButton(tr("强制日结"), action: onForce)
                    .disabled(isWriting)
                    .requiresNetwork()
                PrimaryButton(tr("日结")) {}
                    .disabled(true)
            case let .cancel(version):
                // Undoing a closing is not the page's main answer, so it is not the ink button.
                Button(tr("取消日结"), action: onCancel)
                    .buttonStyle(.mnSecondary(fullWidth: true))
                    .disabled(isWriting || version == nil)
                    .requiresNetwork()
            }
        }
    }

    private var message: String? {
        switch action {
        case let .blocked(reason):
            reason
        case .cancel:
            closing.map { $0.isForced ? tr("第 %d 次日结（强制）", $0.cycleNo) : tr("第 %d 次日结", $0.cycleNo) }
        case .close, .closeConfirmingCash:
            nil
        }
    }
}
