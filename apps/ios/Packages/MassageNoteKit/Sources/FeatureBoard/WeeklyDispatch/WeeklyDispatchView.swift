import MNCore
import MNDesignSystem
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

// Owned by the weekly-dispatch part of FeatureBoard (tech spec 9.11). Signature fixed.

/// 每周排工 sheet content (owners and managers), with its own `NavigationStack` for the title and buttons.
/// Calls `onSaved` after a successful save so the board re-reads.
///
/// `boardVersion` is accepted for the fixed signature only: like the web, the save echoes the `boardVersion`
/// of the weekly-dispatch read, which was read together with the order on screen.
struct WeeklyDispatchView: View {
    private let businessDate: BusinessDate
    private let onSaved: @MainActor () async -> Void
    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts

    init(businessDate: BusinessDate, boardVersion: Int, onSaved: @escaping @MainActor () async -> Void) {
        self.businessDate = businessDate
        self.onSaved = onSaved
        _ = boardVersion
    }

    var body: some View {
        WeeklyDispatchScreen(
            model: WeeklyDispatchModel(
                storeID: context.storeID,
                businessDate: businessDate,
                members: { [context] in context.members },
                refreshMembers: { [context] in try await context.refreshStoreData() },
                toasts: toasts,
            ),
            onSaved: onSaved,
        )
    }
}

/// The sheet itself, separate from `WeeklyDispatchView` so previews need no `StoreContext`.
struct WeeklyDispatchScreen: View {
    @State private var model: WeeklyDispatchModel
    private let onSaved: @MainActor () async -> Void
    @Environment(\.dismiss) private var dismiss

    /// `model` is kept from the first call; later calls (the parent redrawing) are ignored.
    init(model: WeeklyDispatchModel, onSaved: @escaping @MainActor () async -> Void) {
        _model = State(initialValue: model)
        self.onSaved = onSaved
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LoadableView(model.config, retry: { await model.load() }) { _ in
                        WeeklyDispatchForm(model: model)
                    }
                    .padding(MNSpace.page)
                }
                .onChange(of: model.saveState) { _, state in
                    guard state != .idle, state != .saving else { return }
                    withAnimation { proxy.scrollTo(WeeklyDispatchForm.noticeID, anchor: .top) }
                }
            }
            .background(MNColor.ground)
            .navigationTitle(tr("每周排工"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("取消")) { dismiss() }
                        .disabled(model.isSaving)
                }
            }
            .bottomActionBar(message: model.showsGenerateHint ? tr("保存后，在看板点击生成顺序。") : nil) {
                if model.canRestoreAutomatic {
                    SecondaryButton(tr("恢复自动轮转")) { model.restoreAutomaticOrder() }
                        .disabled(model.isSaving)
                }
                PrimaryButton(saveTitle) { Task { await save() } }
                    .disabled(!model.canSave)
                    .requiresNetwork()
            }
            .interactiveDismissDisabled(model.isSaving)
            .sensoryFeedback(.success, trigger: model.savedCount)
            .task { await model.loadIfNeeded() }
        }
    }

    private var saveTitle: String {
        if model.isSaving { return tr("正在保存…") }
        return model.isRetry ? tr("重试") : tr("保存设置")
    }

    /// Closes the sheet first, then lets the board re-read (web: `closeDialog(); await onSaved()`).
    private func save() async {
        guard await model.save() else { return }
        dismiss()
        await onSaved()
    }
}

/// The form below the navigation bar: date and order state, the save notice, and the employee groups.
struct WeeklyDispatchForm: View {
    static let noticeID = "weekly-dispatch-notice"
    let model: WeeklyDispatchModel

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            PageContext {
                Text(model.dateLabel)
            } trailing: {
                if let status = model.orderStatus {
                    StatusPill(status, tone: model.needsSetup && !model.orderReadOnly ? .pending : .neutral)
                }
            }
            .id(Self.noticeID)
            notice
            if model.employees.isEmpty {
                Panel {
                    EmptyStateView(tr("目前没有在职的上班人员。"))
                }
            } else if model.rotationEnabled {
                if !model.fullTimeRows.isEmpty {
                    Panel(tr("全职"), meta: model.isOrderEditable ? tr("长按拖动调整顺序") : nil, separated: true) {
                        ForEach(model.fullTimeRows) { row in
                            WeeklyDispatchRowView(row: row, model: model, isReorderable: model.isOrderEditable)
                        }
                    }
                }
                if !model.otherRows.isEmpty {
                    Panel(tr("兼职"), separated: true) {
                        ForEach(model.otherRows) { row in
                            WeeklyDispatchRowView(row: row, model: model, isReorderable: false)
                        }
                    }
                }
            } else {
                Panel(tr("员工"), separated: true) {
                    ForEach(model.otherRows) { row in
                        WeeklyDispatchRowView(row: row, model: model, isReorderable: false)
                    }
                }
            }
        }
    }

    @ViewBuilder private var notice: some View {
        switch model.saveState {
        case .uncertain:
            Panel {
                NoticeRow {
                    StatusPill(tr("网络不稳定，结果未确认"), tone: .pending)
                }
            }
        case let .conflict(error):
            Panel {
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    Text(error.displayMessage)
                        .font(MNFont.bodyStrong)
                        .foregroundStyle(MNColor.negative)
                    Text(tr("请取消后重新打开，核对最新设置再保存。"))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                    TextButton(tr("重新读取")) { Task { await model.load() } }
                }
                .padding(.horizontal, MNSpace.panel)
                .padding(.top, MNSpace.inset)
            }
        case .idle, .saving:
            EmptyView()
        }
    }
}
