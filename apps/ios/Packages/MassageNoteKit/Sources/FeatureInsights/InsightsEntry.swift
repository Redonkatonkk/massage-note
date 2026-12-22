import MNDesignSystem
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The 经营 tab root, with its own `NavigationStack` (design doc 5.6). Owners and managers only: AppFeature hides
/// the tab from employees, and this view shows a notice instead of reading if one gets here anyway.
public struct InsightsRootView: View {
    @Environment(StoreContext.self) private var context

    public init() {}

    public var body: some View {
        NavigationStack {
            InsightsView(model: InsightsModel(context: context))
                .id(ObjectIdentifier(context))
        }
    }
}

/// The 经营 page (`insights.png`): store name and `已日结至`, the title, the 分析 / 月度 / 礼物卡 switch and the page in
/// front. Reads state and forwards actions only.
struct InsightsView: View {
    @State private var model: InsightsModel

    init(model: InsightsModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                header
                if model.canView {
                    SegmentedPicker(
                        tr("经营"),
                        selection: Binding(get: { model.page }, set: { model.select($0) }),
                        options: InsightsModel.Page.allCases,
                    ) { $0.title }
                    switch model.page {
                    case .analysis: AnalysisView(model: model.analysis)
                    case .monthly: MonthlyView(model: model.monthly)
                    case .giftCards: GiftCardLedgerView(model: model.giftCards)
                    }
                } else {
                    Panel {
                        EmptyStateView(tr("仅店主和经理可查看经营数据"))
                    }
                }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.bottom, MNSpace.page)
        }
        .background(MNColor.ground)
        .refreshable { await model.refresh() }
        .toolbar(.hidden, for: .navigationBar)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            PageContext {
                Text(model.context.storeName)
            } trailing: {
                if let asOf = model.asOfText {
                    Text(asOf).money()
                }
            }
            PageHeader(tr("经营"))
        }
    }
}

#if DEBUG
    #Preview("Insights") {
        InsightsView(model: InsightsPreviewData.insightsModel())
    }

    #Preview("Insights · employee") {
        InsightsView(model: InsightsPreviewData.insightsModel(role: .employee))
    }
#endif
