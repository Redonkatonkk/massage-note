import MNCore
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The page's questions: the unsettled-cash confirmation, the reason sheet (强制日结, 取消已结现金) and the
/// unknown-result retry of a write sent from the page itself (tech spec 7.6, 9.9).
struct ClosingDialogs: ViewModifier {
    @Bindable var model: ClosingModel

    func body(content: Content) -> some View {
        content
            .alert(tr("还有员工现金未结，确认日结？"), isPresented: $model.isConfirmingCash) {
                Button(tr("取消"), role: .cancel) {}
                Button(tr("日结")) { Task { await model.confirmCashClose() } }
                    .requiresNetwork()
            }
            .sheet(item: reasonPrompt) { prompt in
                ClosingReasonSheet(model: model, prompt: prompt)
            }
            .alert(tr("网络不稳定，结果未确认"), isPresented: uncertainPresented, presenting: model.uncertainWrite) { pending in
                Button(tr("取消"), role: .cancel) { model.dismissUncertain() }
                Button(tr("重试")) { Task { await model.retry(pending) } }
                    .requiresNetwork()
            } message: { pending in
                Text(pending.error.displayMessage)
            }
    }

    /// Closing the sheet by swiping goes through the model, like 取消.
    private var reasonPrompt: Binding<ClosingReasonPrompt?> {
        Binding { model.reasonPrompt } set: { if $0 == nil { model.dismissReasonPrompt() } }
    }

    /// The reason sheet shows its own retry; this alert is for writes sent from the page.
    private var uncertainPresented: Binding<Bool> {
        Binding { model.uncertainWrite != nil && model.reasonPrompt == nil } set: { if !$0 { model.dismissUncertain() } }
    }
}
