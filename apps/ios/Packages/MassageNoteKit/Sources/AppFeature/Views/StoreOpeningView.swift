import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// While a store's opening reads run (tech spec 9.1): the store's name and a loading panel; when they fail, the
/// reason with Retry (`LoadableView`) and, for an account with other stores, a way to open another one (as the web's
/// `暂时无法读取店铺` card has the store switcher).
struct StoreOpeningView: View {
    @Environment(StoreContext.self) private var context
    @Environment(\.appActions) private var appActions
    let retry: () async -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                PageHeader(hasFailed ? tr("暂时无法读取店铺") : context.storeName, subtitle: hasFailed ? context.storeName : nil)
                LoadableView(context.status, retry: retry) { _ in
                    EmptyView()
                } placeholder: {
                    OpeningPlaceholder()
                }
                if hasFailed, !context.otherMemberships.isEmpty {
                    otherStores
                }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.vertical, MNSpace.panel)
        }
        .background(MNColor.ground)
    }

    private var hasFailed: Bool {
        guard let error = context.status.error else { return false }
        return !error.isCancellation
    }

    private var otherStores: some View {
        Panel(tr("切换店铺"), separated: true) {
            ForEach(context.otherMemberships) { membership in
                Button {
                    Task { await appActions.switchStore(membership.store.id) }
                } label: {
                    ListRow(membership.store.name) { Chevron() }
                }
                .buttonStyle(.mnRow)
            }
        }
    }
}

/// The first-load panel: a spinner and the web's `正在读取店铺数据…`.
private struct OpeningPlaceholder: View {
    var body: some View {
        Panel {
            HStack(spacing: MNSpace.item) {
                ProgressView()
                Text(tr("正在读取店铺数据…"))
                    .font(MNFont.body)
                    .foregroundStyle(MNColor.muted)
            }
            .frame(maxWidth: .infinity, minHeight: MNSize.touch, alignment: .leading)
            .padding(MNSpace.panel)
        }
    }
}

#Preview("StoreOpeningView") {
    let store = StoreSummary(
        id: "7a000000-0000-4000-8000-000000000001",
        storeCode: "418203",
        name: "Willow Massage",
        timezone: "America/New_York",
        businessCutoffLocal: "22:00",
        globalCommissionBps: 6000,
        status: "ACTIVE",
        version: 4,
    )
    let membership = MembershipSummary(
        id: "7b000000-0000-4000-8000-000000000001",
        role: .owner,
        displayName: "Helen",
        isServiceProvider: false,
        store: store,
    )
    StoreOpeningView(retry: {})
        .environment(StoreContext(membership: membership, memberships: [membership]))
}
