import Foundation
import MNCore
import MNSession
import MNStrings
import Observation

/// The 经营 tab (tech spec 9.10, design doc 5.6): which of 分析 / 月度 / 礼物卡 shows, and the three page models.
/// Each page reads whenever it comes to the front (another page chosen, back from another tab) and keeps its last data
/// on screen meanwhile; pull to refresh reads the page in front. Nothing refreshes on realtime changes (tech spec 8.4).
/// Owners and managers only.
@MainActor
@Observable
final class InsightsModel {
    enum Page: Hashable, CaseIterable, Sendable {
        case analysis
        case monthly
        case giftCards

        var title: String {
            switch self {
            case .analysis: tr("分析")
            case .monthly: tr("月度")
            case .giftCards: tr("礼物卡")
            }
        }
    }

    let context: StoreContext
    let analysis: AnalysisModel
    let monthly: MonthlyModel
    let giftCards: GiftCardLedgerModel
    private(set) var page: Page = .analysis

    init(context: StoreContext) {
        self.context = context
        analysis = AnalysisModel(context: context)
        monthly = MonthlyModel(context: context)
        giftCards = GiftCardLedgerModel(context: context)
    }

    /// AppFeature hides the tab from employees; the page checks again and shows a notice instead of reading.
    var canView: Bool { context.canManage }

    func select(_ page: Page) {
        self.page = page
    }

    /// Pull to refresh: the page in front reads again.
    func refresh() async {
        switch page {
        case .analysis: await analysis.refresh()
        case .monthly: await monthly.refresh()
        case .giftCards: await giftCards.refresh()
        }
    }

    /// `已日结至 12月17日` on the analysis page: the last closed day its results use (`trends.asOf`).
    var asOfText: String? {
        guard page == .analysis, let asOf = analysis.asOf else { return nil }
        return tr("已日结至 %@", InsightsFormat.monthDay(asOf))
    }
}
