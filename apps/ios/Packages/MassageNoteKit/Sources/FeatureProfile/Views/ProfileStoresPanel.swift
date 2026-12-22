import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNStrings
import SwiftUI

/// `我的店铺` (`profile-stores.tsx`): the open store with the user's role and display name, the other stores (tap to
/// switch), and `加入其他店铺` (tech spec 9.3).
struct ProfileStoresPanel: View {
    let model: ProfileModel
    @Environment(StoreContext.self) private var context

    var body: some View {
        Panel(tr("我的店铺"), separated: true) {
            currentStore
            ForEach(model.otherMemberships) { membership in
                Button {
                    Task { await model.switchStore(to: membership) }
                } label: {
                    ListRow(membership.store.name, subtitle: subtitle(membership.role, membership.displayName)) {
                        HStack(spacing: MNSpace.tight) {
                            if model.switchingStoreID == membership.store.id {
                                ProgressView()
                            } else {
                                Text(tr("切换")).font(MNFont.bodyStrong).foregroundStyle(MNColor.text)
                            }
                            Chevron(.right).foregroundStyle(MNColor.muted)
                        }
                    }
                }
                .buttonStyle(.mnRow)
                .disabled(model.switchingStoreID != nil)
                .accessibilityHint(Text(tr("切换到这家店")))
            }
            Button {
                model.open(.joinStore)
            } label: {
                ListRow(tr("加入其他店铺"), subtitle: tr("使用 6 位店铺代码")) {
                    Chevron(.right).foregroundStyle(MNColor.muted)
                }
            }
            .buttonStyle(.mnRow)
        }
    }

    /// The open store: its name is the largest text of the page.
    private var currentStore: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            Text(tr("当前店铺"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
            Text(context.storeName)
                .font(MNFont.summary)
                .foregroundStyle(MNColor.text)
                .fixedSize(horizontal: false, vertical: true)
            Text(subtitle(context.role, context.displayName))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        }
        .padding(MNSpace.panel)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    /// `店主 · 显示名 Helen`.
    private func subtitle(_ role: StoreRole, _ displayName: String) -> String {
        tr("%@ · 显示名 %@", ProfileRules.roleName(role), displayName)
    }
}
