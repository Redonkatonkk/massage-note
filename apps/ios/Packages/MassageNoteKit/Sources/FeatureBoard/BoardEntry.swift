import FeatureClosing
import FeatureEarnings
import FeatureRecordEditor
import FeatureSales
import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

// Entry point of FeatureBoard (tech spec 9.4). Signature fixed: `BoardRootView()`.

/// The 记工 tab: its own `NavigationStack`, the board page at the root. Owners and managers get every row
/// (`ManagerBoardView`), everyone else their own row only (`EmployeeBoardView`). Reads `StoreContext` and
/// `ToastCenter` from the environment; AppFeature rebuilds it for each store.
public struct BoardRootView: View {
    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts
    @Environment(\.boardModelOverride) private var modelOverride
    @State private var model: BoardModel?

    public init() {}

    public var body: some View {
        if let model {
            BoardScreen(model: model)
        } else {
            // The model is made once, outside `body`'s observation, so reading the context in its initializer
            // does not redraw this view.
            MNColor.ground
                .ignoresSafeArea()
                .onAppear { model = modelOverride ?? BoardModel(context: context, toasts: toasts) }
        }
    }
}

extension EnvironmentValues {
    /// Snapshot tests only: the model `BoardRootView` shows instead of making its own, so a test can open the page's
    /// sheets, the record editor and pushed pages inside the real tab bar. Nil in the app.
    @Entry var boardModelOverride: BoardModel?
}

/// The stack, the page and everything it presents.
struct BoardScreen: View {
    @Bindable var model: BoardModel
    @State private var path = NavigationPath()
    @Namespace private var zoom

    var body: some View {
        NavigationStack(path: $path) {
            BoardPage(model: model, zoom: zoom)
                .toolbar(.hidden, for: .navigationBar)
                .navigationTitle(model.title)
                .navigationDestination(for: BoardRoute.self) { route in
                    destination(route)
                }
        }
        .onChange(of: model.route) { _, route in
            guard let route else { return }
            path.append(route)
            model.route = nil
        }
        // On the stack, not the page: a pushed page (the closing page is drawn from the board) keeps the board
        // current; another tab or the record editor does not.
        .onAppear { model.appeared() }
        .onDisappear { model.disappeared() }
        .sheet(item: $model.sheet, onDismiss: model.sheetDismissed) { sheet in
            sheetContent(sheet)
                .offlineNotice()
                .environment(model.context)
                .environment(model.toasts)
        }
        .fullScreenCover(item: $model.editor) { route in
            RecordEditorView(route: route) { outcome in
                model.finishEditor(outcome)
            }
            .environment(model.context)
            .environment(model.toasts)
            .zoomTransition(sourceID: route.id, in: zoom)
        }
        .task {
            model.activate()
            await model.start()
        }
        .task(id: model.isCurrentBusinessDay) {
            await model.runStatusClock()
        }
    }

    @ViewBuilder private func destination(_ route: BoardRoute) -> some View {
        switch route {
        case let .closing(date):
            ClosingView(date: date, board: model.board.value.flatMap { $0.businessDate == date ? $0 : nil })
        case let .memberStatement(membershipID, displayName, date):
            MemberStatementView(membershipID: membershipID, displayName: displayName, date: date)
        }
    }

    @ViewBuilder private func sheetContent(_ sheet: BoardSheet) -> some View {
        switch sheet {
        case let .quickRecord(quick):
            QuickRecordView(model: quick)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        case .calendar:
            BoardCalendarSheet(model: model)
                .presentationDetents([.large])
        case .weeklyDispatch:
            WeeklyDispatchView(businessDate: model.viewDate, boardVersion: model.board.value?.version ?? 0) {
                await model.weeklyDispatchSaved()
            }
        case .rankingExplanation:
            if let board = model.board.value {
                RankingExplanationView(board: board)
            }
        }
    }
}

/// The scrolling page: header, then the layout of the viewer's role, then the sales panels.
struct BoardPage: View {
    @Bindable var model: BoardModel
    let zoom: Namespace.ID

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                BoardHeader(model: model)
                LoadableView(model.board, lastUpdated: model.loadedAt, retry: { await model.reload() }) { board in
                    VStack(alignment: .leading, spacing: MNSpace.panel) {
                        if model.canManage {
                            ManagerBoardView(model: model, board: board, zoom: zoom)
                        } else {
                            EmployeeBoardView(model: model, display: model.employeeDisplay, zoom: zoom)
                        }
                        BoardSalesPanels(model: model)
                    }
                }
            }
            .padding(MNSpace.page)
        }
        .background(MNColor.ground)
        .refreshable { await model.reload() }
    }
}

/// Gift card sales and lost customers at the bottom of the board (FeatureSales, tech spec 9.7).
struct BoardSalesPanels: View {
    let model: BoardModel

    var body: some View {
        if model.showsSalesPanels, let board = model.salesBoard {
            GiftCardSalesPanel(board: board) { await model.reloadBoardAndCalendar() }
            LostCustomersPanel(businessDate: board.businessDate, isDayClosed: board.isClosed)
        }
    }
}
