import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The account deletion flow (tech spec 9.13): what deletion does, the stores still owned, `DELETE` typed to confirm,
/// then `DELETE /me` and the sign-out with `账号已删除`. It needs no `StoreContext`, only `ToastCenter` and
/// `\.appActions`, so it also works outside a store. Push it in a `NavigationStack`, or present
/// `NavigationStack { DeleteAccountView() }`.
public struct DeleteAccountView: View {
    @Environment(ToastCenter.self) private var toasts

    public init() {}

    public var body: some View {
        DeleteAccountPage(model: DeleteAccountModel(toasts: toasts))
    }
}

/// The page itself; reads state and forwards actions.
struct DeleteAccountPage: View {
    @State private var model: DeleteAccountModel
    @Environment(\.appActions) private var appActions
    @Environment(ToastCenter.self) private var toasts
    @FocusState private var confirmationFocused: Bool

    init(model: DeleteAccountModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                DeletionFactsPanel()
                LoadableView(
                    model.ownedStores,
                    sample: ProfilePlaceholder.ownedStores,
                    retry: { await model.load() },
                ) { stores in
                    if !stores.isEmpty {
                        OwnedStoresPanel(
                            stores: stores,
                            notice: model.ownershipNotice,
                            transfer: { model.transferOwnership(of: $0) },
                            delete: { model.requestDeletion(of: $0) },
                        )
                    }
                }
                confirmationPanel
            }
            .padding(MNSpace.page)
        }
        .background(MNColor.ground)
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await model.load() }
        .bottomActionBar(message: barMessage) {
            Button(buttonTitle, role: .destructive) {
                confirmationFocused = false
                Task { await model.deleteAccount() }
            }
            .buttonStyle(.mnPrimary)
            .disabled(!model.canDelete)
            .requiresNetwork()
        }
        .navigationTitle(tr("删除账号"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(model.isDeleting || model.isDeleted)
        .task { await model.appear() }
        .onAppear { model.enter(appActions) }
        .onDisappear {
            // Safari and the store sheet cover the page without leaving the flow.
            guard model.webPage == nil, model.storeToDelete == nil else { return }
            Task { await model.leave() }
        }
        .sheet(item: $model.storeToDelete, onDismiss: storeSheetClosed) { store in
            DeleteStoreSheet(model: deleteStoreModel(store))
        }
        .fullScreenCover(item: $model.webPage) { page in
            SafariView(url: page.url(site: model.siteURL)) { Task { await model.webClosed() } }
                .ignoresSafeArea()
        }
        .sensoryFeedback(trigger: model.isDeleting) { _, isDeleting in isDeleting ? .warning : nil }
    }

    /// Step 3: `DELETE` typed to confirm; closed while a store is still owned.
    private var confirmationPanel: some View {
        Panel(tr("确认删除")) {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                LabeledField(tr("输入 DELETE 确认删除账号"), hint: confirmationHint) {
                    TextField(tr("输入 DELETE 确认删除账号"), text: $model.confirmation, prompt: Text(verbatim: "DELETE"))
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .focused($confirmationFocused)
                        .inputChrome(isFocused: confirmationFocused)
                }
                .disabled(!model.acceptsConfirmation)
                if model.uncertainty != nil {
                    FormNotice(tr("网络不稳定，结果未确认"))
                }
            }
            .padding([.horizontal, .bottom], MNSpace.panel)
        }
    }

    private var confirmationHint: String? {
        switch model.step {
        case .ownedStores: tr("先转移或删除上面的店铺，才能删除账号。")
        case .loading, .confirmation, .deleted: nil
        }
    }

    private var barMessage: String? {
        model.step == .ownedStores ? tr("你还是店主，请先转移店主或删除店铺") : nil
    }

    private var buttonTitle: String {
        if model.isDeleting || model.isDeleted { return tr("正在删除…") }
        return model.uncertainty == nil ? tr("删除账号") : tr("重试")
    }

    private func storeSheetClosed() {
        Task { await model.storeSheetClosed() }
    }

    private func deleteStoreModel(_ store: OwnedStore) -> DeleteStoreModel {
        let sheet = DeleteStoreModel(store: store, toasts: toasts)
        sheet.onDeleted = { [model] deleted in model.storeDeleted(deleted) }
        sheet.onUnconfirmed = { [model] in model.storeDeletionUnconfirmed() }
        return sheet
    }
}

/// Step 1: what deletion does and keeps (tech spec 9.13 step 1, 5.3).
struct DeletionFactsPanel: View {
    var body: some View {
        Panel(tr("删除账号会怎样")) {
            VStack(alignment: .leading, spacing: MNSpace.item) {
                fact(tr("会删除你的登录身份、手机号和密码。"))
                fact(tr("你在各店的历史记工和账目会保留在店里。"))
                fact(tr("助手对话记录会与你的账号脱钩，不再能被任何人查看。"))
                fact(tr("此操作不能撤销。"), isWarning: true)
            }
            .padding([.horizontal, .bottom], MNSpace.panel)
        }
    }

    private func fact(_ text: String, isWarning: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
            Text(verbatim: "•").accessibilityHidden(true)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
        .font(isWarning ? MNFont.bodyStrong : MNFont.body)
        .foregroundStyle(isWarning ? MNColor.negative : MNColor.text)
    }
}

#if DEBUG
    #Preview("Delete account · owner") {
        NavigationStack {
            ProfilePreview.deleteAccount(me: ProfilePreview.ownerMe)
        }
        .environment(ToastCenter())
    }

    #Preview("Delete account · employee") {
        NavigationStack {
            ProfilePreview.deleteAccount(me: ProfilePreview.employeeMe)
        }
        .environment(ToastCenter())
    }
#endif
