import MNCore
import MNDesignSystem
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The 收入 tab root (by day and by month), with its own `NavigationStack`. Uses `StoreContext.membershipID`.
public struct EarningsRootView: View {
    @Environment(StoreContext.self) private var context

    public init() {}

    public var body: some View {
        NavigationStack {
            EarningsView(model: EarningsModel(context: context))
                .id(ObjectIdentifier(context))
        }
    }
}

/// The 收入 tab's page (`earnings.png`): store and name, 我的收入 with 按日 / 按月, then the day statement or the month.
/// Reads state and forwards actions only; `EarningsModel` does the work.
struct EarningsView: View {
    @State private var model: EarningsModel

    init(model: EarningsModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                header
                switch model.mode {
                case .day:
                    DayStepper(model: model)
                    LoadableView(
                        model.day,
                        sample: StatementPlaceholder.day(model.date, role: model.statementRole),
                        lastUpdated: model.dayLoadedAt,
                        retry: { await model.reload() },
                    ) { statement in
                        StatementContent(statement: statement)
                    }
                case .month:
                    MonthStepper(model: model)
                    LoadableView(
                        model.monthStatement,
                        sample: StatementPlaceholder.month(model.month),
                        lastUpdated: model.monthLoadedAt,
                        retry: { await model.reload() },
                    ) { statement in
                        EarningsMonthContent(statement: statement) { model.select($0) }
                    }
                }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.bottom, MNSpace.page)
        }
        .background(MNColor.ground)
        .refreshable { await model.refresh() }
        .task(id: model.readKey) { await model.appear() }
        .task { await model.observeChanges() }
        .sheet(isPresented: $model.isCalendarPresented) {
            EarningsCalendarSheet(model: model)
                .offlineNotice()
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            PageContext {
                Text(verbatim: "\(model.context.storeName) · \(model.context.displayName)")
            }
            PageHeader(tr("我的收入")) {
                SegmentedPicker(
                    tr("我的收入"),
                    selection: Binding(get: { model.mode }, set: { model.setMode($0) }),
                    options: EarningsModel.Mode.allCases,
                ) { mode in
                    mode == .day ? tr("按日") : tr("按月")
                }
                .fixedSize()
            }
        }
    }
}

#if DEBUG
    #Preview("Earnings · by day") {
        EarningsView(model: EarningsPreviewData.earningsModel())
            .environment(ToastCenter())
    }

    #Preview("Earnings · owner") {
        EarningsView(model: EarningsPreviewData.earningsModel(role: .owner))
            .environment(ToastCenter())
    }
#endif
