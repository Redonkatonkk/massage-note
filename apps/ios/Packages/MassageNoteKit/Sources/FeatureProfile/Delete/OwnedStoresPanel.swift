import MNDesignSystem
import MNStrings
import SwiftUI

/// Step 2 (tech spec 9.13): the stores the account still owns, each with `去网页转移店主` and `删除这家店`.
struct OwnedStoresPanel: View {
    let stores: [OwnedStore]
    /// The server's reason after a refused deletion (409 `ACCOUNT_OWNS_STORE`).
    let notice: String?
    let transfer: (OwnedStore) -> Void
    let delete: (OwnedStore) -> Void

    var body: some View {
        Panel(tr("你还是这些店的店主"), separated: true) {
            Text(notice ?? tr("删除账号前，请把店主转给别人，或删除这家店。"))
                .font(MNFont.label)
                .foregroundStyle(notice == nil ? MNColor.muted : MNColor.negative)
                .fixedSize(horizontal: false, vertical: true)
                .padding([.horizontal, .bottom], MNSpace.panel)
            ForEach(stores) { store in
                VStack(alignment: .leading, spacing: MNSpace.item) {
                    Text(store.name)
                        .font(MNFont.panelTitle)
                        .foregroundStyle(MNColor.text)
                        .fixedSize(horizontal: false, vertical: true)
                    AdaptiveStack(spacing: MNSpace.panel) {
                        SecondaryButton(tr("去网页转移店主")) { transfer(store) }
                            .accessibilityHint(Text(tr("在网页版的店铺设置里转移店主")))
                        Button(tr("删除这家店"), role: .destructive) { delete(store) }
                            .buttonStyle(.mnText)
                    }
                }
                .padding(MNSpace.panel)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .contain)
                .accessibilityLabel(Text(store.name))
            }
        }
    }
}
