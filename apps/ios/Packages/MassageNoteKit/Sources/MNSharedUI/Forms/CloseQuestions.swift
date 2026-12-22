import MNStrings
import SwiftUI

public extension View {
    /// The two questions a form can ask before it closes: 放弃未保存的修改？ when something was typed, 结果未确认，仍要关闭？
    /// when a write may have run (tech spec 7.6). Put it on the form's content; the form's model decides which one shows.
    /// `discard` runs for 放弃修改, `retry` for 重试 and `close` for 仍要关闭.
    func closeQuestions(
        isConfirmingDiscard: Binding<Bool>,
        isConfirmingUnconfirmedClose: Binding<Bool>,
        discard: @escaping @MainActor () async -> Void,
        retry: @escaping @MainActor () async -> Void,
        close: @escaping @MainActor () async -> Void,
    ) -> some View {
        confirmationDialog(tr("放弃未保存的修改？"), isPresented: isConfirmingDiscard, titleVisibility: .visible) {
            Button(tr("放弃修改"), role: .destructive) { Task { await discard() } }
            Button(tr("继续编辑"), role: .cancel) {}
        }
        .confirmationDialog(
            tr("结果未确认，仍要关闭？"),
            isPresented: isConfirmingUnconfirmedClose,
            titleVisibility: .visible,
        ) {
            Button(tr("重试")) { Task { await retry() } }
                .requiresNetwork()
            Button(tr("仍要关闭"), role: .destructive) { Task { await close() } }
            Button(tr("取消"), role: .cancel) {}
        } message: {
            Text(tr("刚才的操作可能没有完成，关闭后不会再重试。"))
        }
    }
}
