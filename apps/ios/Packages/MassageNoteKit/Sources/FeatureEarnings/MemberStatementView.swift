import MNCore
import MNDesignSystem
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// 个人日结: one member's day statement for owners and managers (from a board row or the closing page), with
/// "已结现金" / reopen at the bottom. Pushed or presented by the caller; has no `NavigationStack` of its own.
public struct MemberStatementView: View {
    private let membershipID: String
    private let displayName: String
    private let date: BusinessDate
    @Environment(StoreContext.self) private var context

    public init(membershipID: String, displayName: String, date: BusinessDate) {
        self.membershipID = membershipID
        self.displayName = displayName
        self.date = date
    }

    public var body: some View {
        MemberStatementScreen(
            model: MemberStatementModel(context: context, membershipID: membershipID, displayName: displayName, date: date),
        )
        .id(Key(context: ObjectIdentifier(context), membershipID: membershipID, date: date))
    }

    /// Another store, member or day is a new page, so nothing of the previous statement shows.
    private struct Key: Hashable {
        var context: ObjectIdentifier
        var membershipID: String
        var date: BusinessDate
    }
}

/// 个人日结's page: the member's name and day, the same statement as the 收入 tab, and the cash button at the bottom
/// for owners and managers. Reads state and forwards actions only; `MemberStatementModel` does the work.
struct MemberStatementScreen: View {
    @State private var model: MemberStatementModel
    @Environment(ToastCenter.self) private var toasts

    init(model: MemberStatementModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                PageHeader(model.displayName, subtitle: DateDisplay.day(model.date, chinese: MNStrings.isChinese))
                LoadableView(
                    model.statement,
                    sample: StatementPlaceholder.day(model.date, role: model.statementRole),
                    lastUpdated: model.loadedAt,
                    retry: { await model.reload() },
                ) { statement in
                    StatementContent(statement: statement)
                }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.vertical, MNSpace.panel)
        }
        .background(MNColor.ground)
        .refreshable { await model.reload() }
        .task { await model.appear() }
        .task { await model.observeChanges() }
        .sensoryFeedback(.success, trigger: model.confirmedWrites)
        .navigationTitle(tr("个人日结"))
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if model.showsCashAction {
                CashActionBar(model: model) { model.toggleCash(toasts: toasts) } onRetry: {
                    model.retryCash(toasts: toasts)
                }
            }
        }
    }
}

/// The bottom bar: 已结现金 (ink) while the cash is due, 取消已结现金 (outlined) once settled, 正在保存… while a write
/// runs, and 重试 under 网络不稳定，结果未确认 after a write whose result is unknown (tech spec 7.6).
private struct CashActionBar: View {
    let model: MemberStatementModel
    let onToggle: () -> Void
    let onRetry: () -> Void

    var body: some View {
        BottomActionBar(message: model.unconfirmedWrite == nil ? nil : tr("网络不稳定，结果未确认")) {
            if model.unconfirmedWrite != nil {
                PrimaryButton(model.isSaving ? tr("正在保存…") : tr("重试"), action: onRetry)
                    .disabled(model.isSaving)
                    .requiresNetwork()
            } else if model.cashIsSettled {
                SecondaryButton(model.isSaving ? tr("正在保存…") : tr("取消已结现金"), fullWidth: true, action: onToggle)
                    .disabled(model.isSaving)
                    .requiresNetwork()
            } else {
                PrimaryButton(model.isSaving ? tr("正在保存…") : tr("已结现金"), action: onToggle)
                    .disabled(model.isSaving)
                    .requiresNetwork()
            }
        }
    }
}

#if DEBUG
    #Preview("Member statement · unsettled") {
        NavigationStack {
            MemberStatementScreen(model: EarningsPreviewData.memberStatementModel())
        }
        .environment(ToastCenter())
    }

    #Preview("Member statement · settled") {
        NavigationStack {
            MemberStatementScreen(model: EarningsPreviewData.memberStatementModel(settled: true))
        }
        .environment(ToastCenter())
    }
#endif
