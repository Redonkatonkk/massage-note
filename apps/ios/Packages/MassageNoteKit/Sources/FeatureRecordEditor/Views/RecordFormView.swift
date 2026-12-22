import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// Pages pushed from the form (design doc 3: 记工详情 → 礼物卡付款、接手分成).
enum RecordFormPage: Hashable {
    case giftCard
    case handoff
}

/// Fields the form focuses by itself.
enum RecordFormField: Hashable {
    /// 刷卡大费, focused when the editor opens from a chip's money area.
    case cardService
}

/// The record form (tech spec 9.6, design doc 5.3, `shots/record.png`): white sections on the ground color with an
/// 8 pt band between them, the bottom bar with 删除记录 and 保存, 关闭 in the navigation bar. Lives inside the
/// editor's `NavigationStack`.
struct RecordFormView: View {
    @Bindable var model: RecordFormModel
    @FocusState private var focus: RecordFormField?

    var body: some View {
        ScrollView {
            VStack(spacing: MNSpace.item) {
                RecordNotices(model: model)
                sections
                    .disabled(!model.canEdit)
            }
            .padding(.bottom, MNSpace.panel)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(MNColor.ground)
        .navigationTitle(model.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(tr("关闭")) { model.requestClose() }
                    .disabled(model.isBusy)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if model.hasBottomActions {
                BottomActionBar { RecordActionBar(model: model) }
            }
        }
        .navigationDestination(for: RecordFormPage.self) { page in
            switch page {
            case .giftCard: GiftCardPaymentView(model: model)
            case .handoff: HandoffSplitView(model: model)
            }
        }
        .closeQuestions(
            isConfirmingDiscard: $model.isConfirmingDiscard,
            isConfirmingUnconfirmedClose: $model.isConfirmingUnconfirmedClose,
            discard: { model.discardChanges() },
            retry: { await model.retryUncertainWrite() },
            close: { model.close() },
        )
        .interactiveDismissDisabled(model.blocksInteractiveDismiss)
        .sensoryFeedback(.warning, trigger: model.isDeleteArmed) { _, armed in armed }
        .sensoryFeedback(.success, trigger: model.completedWrites)
        .task {
            if model.initialFocus == .cardServiceFee, model.canEdit { focus = .cardService }
        }
    }

    @ViewBuilder private var sections: some View {
        switch model.kind {
        case .placeholder:
            SavedPlaceholderSection(model: model)
        case .newPlaceholder:
            NewPlaceholderSection(model: model)
        case .detailed:
            // A new record starts with the service, as on the web: payment needs a service first.
            if model.isNew { RecordServiceSection(model: model) }
            RecordPaymentSection(model: model, focus: $focus)
            if !model.isNew { RecordServiceSection(model: model) }
            RecordAdjustmentsSection(model: model)
        }
    }
}

/// The bottom bar: 删除记录 (two taps) and the one ink button, which is 保存, 重试 after an unconfirmed write, or
/// 取消日结后修改 on a closed day for owners and managers.
struct RecordActionBar: View {
    let model: RecordFormModel

    var body: some View {
        if model.canDelete {
            TextButton(model.deleteTitle, role: .destructive) {
                Task { await model.tapDelete() }
            }
            .disabled(model.isBusy || model.uncertainWrite != nil)
            .requiresNetwork()
        }
        if model.uncertainWrite != nil {
            PrimaryButton(model.isBusy ? tr("处理中…") : tr("重试")) {
                Task { await model.retryUncertainWrite() }
            }
            .disabled(model.isBusy)
            .requiresNetwork()
        } else if model.canSave {
            PrimaryButton(model.isBusy ? tr("处理中…") : tr("保存")) {
                Task { await model.save() }
            }
            .disabled(model.isBusy)
            .requiresNetwork()
        } else if model.canRequestCancelClosing {
            PrimaryButton(tr("取消日结后修改")) { model.requestCancelClosing() }
        }
    }
}
