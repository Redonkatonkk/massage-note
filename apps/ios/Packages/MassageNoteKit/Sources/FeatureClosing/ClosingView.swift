import FeatureEarnings
import FeatureRecordEditor
import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

// Entry point of FeatureClosing (tech spec 9.9). `ClosingView(date:)` is a fixed signature FeatureBoard calls; change
// it only together with every caller.

/// The closing page for `date` (owners and managers), pushed onto the board's `NavigationStack`; it has no stack of
/// its own. Reads `StoreContext` and `ToastCenter` from the environment. A member row pushes
/// `MemberStatementView` with its own `navigationDestination`, so the board's stack must accept any `Hashable`
/// value (a `NavigationPath`, or no path).
public struct ClosingView: View {
    private let date: BusinessDate
    private let board: BoardResponse?

    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts

    public init(date: BusinessDate) {
        self.date = date
        board = nil
    }

    /// The same page with the board of `date` the caller already shows: warning rows then name each record
    /// (`Mei Lin · 5:00 PM 大身体`) and the cash panel ends with the drawer balance. Optional; nothing is read for it.
    /// Once the caller's board moves to another day, pass nil or that board: the page keeps what it had of `date`.
    public init(date: BusinessDate, board: BoardResponse?) {
        self.date = date
        self.board = board
    }

    public var body: some View {
        ClosingScreen(
            model: ClosingModel(context: context, toasts: toasts, date: date),
            board: board.flatMap { ClosingBoardContext(board: $0, date: date, timeZone: context.timeZone) },
        )
        .id(Key(context: ObjectIdentifier(context), date: date))
    }

    /// Another store or day is a new page, so nothing of the previous day shows.
    private struct Key: Hashable {
        var context: ObjectIdentifier
        var date: BusinessDate
    }
}

/// What a member row pushes: that member's statement for the day (`MemberStatementView`).
struct ClosingMemberRoute: Hashable {
    let membershipID: String
    let displayName: String
    let date: BusinessDate
}

/// Scroll targets on the page.
private enum ClosingAnchor: Hashable {
    case cash
}

/// The closing page (design doc 5.5, `shots/closing.png`): header, 日结前检查, 员工现金, 全店日结合计 and the
/// bottom action. Reads state and forwards actions only; `ClosingModel` does the work.
struct ClosingScreen: View {
    @State private var model: ClosingModel
    private let board: ClosingBoardContext?

    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts

    init(model: ClosingModel, board: ClosingBoardContext?) {
        _model = State(initialValue: model)
        self.board = board
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    header
                    checks { withAnimation { proxy.scrollTo(ClosingAnchor.cash, anchor: .top) } }
                    cashPanel.id(ClosingAnchor.cash)
                    // The checks panel above shows the preview's loading and errors.
                    if let totals = model.preview.value?.storeTotals {
                        ClosingTotalsPanel(totals: totals)
                    }
                }
                .padding(.horizontal, MNSpace.page)
                .padding(.top, MNSpace.item)
                .padding(.bottom, MNSpace.page)
            }
            .background(MNColor.ground)
            .refreshable { await model.reload() }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { bottomBar }
        .navigationTitle(tr("日结"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // The title is drawn in the content (design doc 4.3); the bar keeps it for the back button only.
            ToolbarItem(placement: .principal) { Text(verbatim: "").accessibilityHidden(true) }
        }
        .navigationDestination(for: ClosingMemberRoute.self) { route in
            MemberStatementView(membershipID: route.membershipID, displayName: route.displayName, date: route.date)
        }
        .fullScreenCover(item: $model.editorRoute) { route in
            RecordEditorView(route: route) { model.editorFinished($0) }
                .environment(context)
                .environment(toasts)
                .environment(\.timeZone, context.timeZone)
        }
        .modifier(ClosingDialogs(model: model))
        .onChange(of: board, initial: true) { _, board in model.boardChanged(board) }
        .task { await model.appear() }
        .task { await model.observeChanges() }
    }

    private var header: some View {
        PageHeader(tr("日结"), subtitle: DateDisplay.day(model.date, chinese: MNStrings.isChinese)) {
            if let preview = model.preview.value {
                StatusPill(preview.isClosed ? tr("已日结") : tr("未日结"), tone: preview.isClosed ? .positive : .neutral)
            }
        }
    }

    private func checks(showCash: @escaping () -> Void) -> some View {
        LoadableView(model.preview, lastUpdated: model.previewUpdated, retry: { await model.reload() }) { preview in
            ClosingChecksPanel(
                warnings: preview.warnings,
                cashDueCents: model.cash.value.map { CashDue.totalDueCents($0.rows) },
                recordLines: model.board?.recordLines ?? [:],
                onOpenRecord: { model.openRecord($0) },
                onShowCash: showCash,
            )
        }
    }

    private var cashPanel: some View {
        LoadableView(model.cash, lastUpdated: model.cashUpdated, retry: { await model.reload() }) { cash in
            ClosingCashPanel(
                rows: cash.rows,
                drawer: model.board?.cashBalance,
                isWriting: model.isWriting,
                statementRoute: { model.statementRoute(for: $0) },
                onSettle: { row in Task { await model.settle(row) } },
                onReopen: { model.beginReopen($0) },
                onSettleAll: { Task { await model.settleAll() } },
            )
        }
    }

    @ViewBuilder private var bottomBar: some View {
        if let action = model.pageAction {
            ClosingBottomBar(
                action: action,
                closing: model.preview.value?.activeClosing,
                isWriting: model.isWriting,
                onClose: { Task { await model.close() } },
                onForce: { model.beginForce() },
                onCancel: { Task { await model.cancelClosing() } },
            )
        }
    }
}
