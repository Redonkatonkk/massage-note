import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The 我的 page (design doc 6): the open store and the other stores, the account, language, help, privacy and the
/// assistant's data sharing, the two sign-outs and the version, then account deletion as its own last section. Reads
/// state and forwards actions.
struct ProfileView: View {
    @Bindable var model: ProfileModel
    @Environment(StoreContext.self) private var context
    @Environment(\.appActions) private var appActions
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                header
                ProfileStoresPanel(model: model)
                LoadableView(
                    model.account,
                    sample: ProfilePlaceholder.account,
                    retry: { await model.load() },
                ) { me in
                    ProfileAccountPanel(me: me) { model.open($0) }
                }
                ProfileSettingsPanel(model: model) { openLanguageSettings() }
                ProfileSessionsPanel(model: model)
                ProfileDeletePanel { model.open(.deleteAccount) }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.bottom, MNSpace.page)
        }
        .background(MNColor.ground)
        .refreshable { await model.load() }
        .task { await model.appear() }
        .onAppear { model.appActions = appActions }
        .toolbar(.hidden, for: .navigationBar)
        .fullScreenCover(item: $model.webPage) { page in
            SafariView(url: page.url(site: model.siteURL)) { model.webPage = nil }
                .ignoresSafeArea()
        }
        .confirmationDialog(
            tr("撤销全部会话？"),
            isPresented: $model.isRevokeConfirmationPresented,
            titleVisibility: .visible,
        ) {
            Button(tr("撤销全部会话"), role: .destructive) { Task { await model.revokeAll() } }
                .requiresNetwork()
            Button(tr("取消"), role: .cancel) {}
        } message: {
            Text(tr("所有设备上的登录都会失效，包括这台设备。"))
        }
        .alert(tr("网络不稳定，结果未确认"), isPresented: revokeUncertain) {
            Button(tr("重试")) { Task { await model.revokeAll() } }
                .requiresNetwork()
            Button(tr("取消"), role: .cancel) { model.dismissRevokeUncertainty() }
        } message: {
            Text(tr("撤销全部会话可能没有完成，请重试。"))
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            PageContext {
                Text(verbatim: "\(context.storeName) · \(context.displayName)")
            }
            PageHeader(tr("我的"))
        }
    }

    private var revokeUncertain: Binding<Bool> {
        Binding { model.revokeUncertainty != nil } set: { if !$0 { model.dismissRevokeUncertainty() } }
    }

    /// `语言`: the app's page in Settings, where iOS switches the language and relaunches (tech spec 11.4).
    private func openLanguageSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
}

#if DEBUG
    #Preview("Profile · owner") {
        ProfilePreview.root(me: ProfilePreview.ownerMe)
    }

    #Preview("Profile · employee, large text") {
        ProfilePreview.root(me: ProfilePreview.employeeMe)
            .dynamicTypeSize(.accessibility3)
    }
#endif
