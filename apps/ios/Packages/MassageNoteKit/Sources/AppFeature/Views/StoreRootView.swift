import FeatureAssistant
import FeatureBoard
import FeatureEarnings
import FeatureInsights
import FeatureProfile
import MNSession
import MNStrings
import SwiftUI

/// The `ready` phase: the store's opening screen until `context.status` is loaded, then the tab bar. Provides the
/// store to every page (`@Environment(StoreContext.self)`) and its business time zone (`\.timeZone`).
struct StoreRootView: View {
    let context: StoreContext
    let retry: () async -> Void

    var body: some View {
        Group {
            if context.status.value != nil {
                StoreTabView(showsInsights: context.canManage)
            } else {
                StoreOpeningView(retry: retry)
            }
        }
        .environment(context)
        .environment(\.timeZone, context.timeZone)
    }
}

/// The tabs of design doc 3: 记工, 收入, 经营 (owners and managers), 助手, 我的. Each root owns its
/// `NavigationStack`; the bar itself is the system's (design doc 4.5).
enum AppTab: Hashable {
    case board
    case earnings
    case insights
    case assistant
    case profile
}

struct StoreTabView: View {
    let showsInsights: Bool
    @State private var selection: AppTab

    /// `selection` is the tab shown first: 记工 in the app; snapshot tests start on other tabs.
    init(showsInsights: Bool, selection: AppTab = .board) {
        self.showsInsights = showsInsights
        _selection = State(initialValue: selection)
    }

    var body: some View {
        TabView(selection: $selection) {
            Tab(tr("记工"), systemImage: "list.clipboard", value: AppTab.board) {
                BoardRootView()
            }
            Tab(tr("收入"), systemImage: "dollarsign.circle", value: AppTab.earnings) {
                EarningsRootView()
            }
            if showsInsights {
                Tab(tr("经营"), systemImage: "chart.bar.xaxis", value: AppTab.insights) {
                    InsightsRootView()
                }
            }
            Tab(tr("助手"), systemImage: "sparkles", value: AppTab.assistant) {
                AssistantRootView()
            }
            Tab(tr("我的"), systemImage: "person", value: AppTab.profile) {
                ProfileRootView()
            }
        }
    }
}
