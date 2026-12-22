import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// `loadingAccount`: `GET /me` after launch or a sign-in. A spinner on the page color; there is no content yet whose
/// shape a skeleton could take.
struct AccountLoadingView: View {
    var body: some View {
        VStack(spacing: MNSpace.panel) {
            ProgressView()
            Text(tr("正在加载…"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(MNColor.ground)
        .accessibilityElement(children: .combine)
    }
}

/// `failed`: `GET /me` failed for another reason than a lost session (tech spec 9.1 step 2). The web's
/// `暂时无法打开系统` with the reason and Retry, drawn by `LoadableView`, then `退出账号`: some reasons stay (a disabled
/// account), and the app has no address bar to reach the sign-in page another way.
struct AccountFailedView: View {
    let error: AppError
    let retry: () async -> Void
    let signOut: () async -> Void
    @State private var isSigningOut = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                PageHeader(tr("暂时无法打开系统"))
                LoadableView(Loadable<Void>.failed(error, previous: nil), retry: retry) { _ in
                    EmptyView()
                }
                TextButton(isSigningOut ? tr("正在退出…") : tr("退出账号")) {
                    isSigningOut = true
                    Task {
                        await signOut()
                        isSigningOut = false
                    }
                }
            }
            .disabled(isSigningOut)
            .padding(.horizontal, MNSpace.page)
            .padding(.vertical, MNSpace.panel)
        }
        .background(MNColor.ground)
    }
}

/// `upgradeRequired` (426 `CLIENT_UPGRADE_REQUIRED`, tech spec 5.2): the only thing to do is update. With the App
/// Store link configured (`AppStoreLink`) one button opens it; without it the page says where to update.
struct UpgradeRequiredView: View {
    let appStoreURL: URL?
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                PageHeader(tr("需要更新 App"))
                Panel {
                    VStack(alignment: .leading, spacing: MNSpace.item) {
                        Text(tr("当前 App 版本过旧，请更新后继续使用"))
                            .font(MNFont.body)
                            .foregroundStyle(MNColor.text)
                        if appStoreURL == nil {
                            Text(tr("请打开 App Store 或 TestFlight，把 Massage Note 更新到最新版本。"))
                                .font(MNFont.label)
                                .foregroundStyle(MNColor.muted)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(MNSpace.panel)
                }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.vertical, MNSpace.panel)
        }
        .background(MNColor.ground)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let appStoreURL {
                BottomActionBar {
                    PrimaryButton(tr("前往 App Store 更新")) { openURL(appStoreURL) }
                }
            }
        }
    }
}

#Preview("AccountLoadingView") {
    AccountLoadingView()
}

#Preview("AccountFailedView") {
    AccountFailedView(error: AppError(kind: .network, code: AppError.Code.network), retry: {}, signOut: {})
}

#Preview("UpgradeRequiredView") {
    UpgradeRequiredView(appStoreURL: URL(string: "https://apps.apple.com/app/id0000000000"))
}

#Preview("UpgradeRequiredView · no link") {
    UpgradeRequiredView(appStoreURL: nil)
        .dynamicTypeSize(.accessibility3)
}
