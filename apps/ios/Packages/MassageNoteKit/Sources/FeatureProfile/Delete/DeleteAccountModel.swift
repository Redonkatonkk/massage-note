import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// The account deletion flow (tech spec 9.13 steps 1–5, 5.3), on one page in the order of the steps: what deletion
/// does, the stores the account still owns, `DELETE` typed to confirm, then `DELETE /me`.
@MainActor
@Observable
final class DeleteAccountModel {
    /// Where the flow stands. The explanation (step 1) is always on top of the page.
    enum Step: Equatable, Sendable {
        /// Reading which stores the account owns.
        case loading
        /// Step 2: stores to transfer or delete first; `删除账号` is disabled.
        case ownedStores
        /// Step 3: type `DELETE`, then `删除账号` (step 4).
        case confirmation
        /// Step 5: the account is gone; the app is signing out.
        case deleted
    }

    /// The stores the account owns: from `GET /me`, replaced by the list of a 409 `ACCOUNT_OWNS_STORE`.
    private(set) var ownedStores: Loadable<[OwnedStore]> = .idle
    /// What the user typed to confirm.
    var confirmation = ""
    private(set) var isDeleting = false
    /// `DELETE /me` may or may not have run: `重试` sends it again with the same key (tech spec 7.6).
    private(set) var uncertainty: AppError?
    /// The server's reason after 409 `ACCOUNT_OWNS_STORE`, shown above the stores (back to step 2).
    private(set) var ownershipNotice: String?
    private(set) var isDeleted = false
    /// The store whose deletion sheet is open.
    var storeToDelete: OwnedStore?
    /// The web page shown in Safari (`去网页转移店主`).
    var webPage: WebPage?

    /// AppFeature's actions; the view hands them over when it appears.
    @ObservationIgnored var appActions: AppActions = .noop

    /// A store was deleted, or may have been, or the web was opened: the app re-reads the account when the flow is left.
    @ObservationIgnored private(set) var accountMayHaveChanged = false
    /// A store's deletion was not confirmed: the list may still name it, and is read again once its sheet closes.
    @ObservationIgnored private var ownedStoresMayHaveChanged = false
    /// One key per opening of the flow; kept for the retry of an unconfirmed deletion, replaced after a refusal.
    @ObservationIgnored private var key: IdempotencyKey
    @ObservationIgnored private let toasts: ToastCenter

    @ObservationIgnored @Dependency(\.accountClient) private var accountClient
    @ObservationIgnored @Dependency(\.apiEnvironment) private var environment
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    init(toasts: ToastCenter) {
        @Dependency(\.uuid) var uuid
        self.toasts = toasts
        key = IdempotencyKey(uuid: uuid())
    }

    var step: Step {
        if isDeleted { return .deleted }
        guard let stores = ownedStores.value else { return .loading }
        return stores.isEmpty ? .confirmation : .ownedStores
    }

    /// Step 3: the confirmation field takes input only once no store is left.
    var acceptsConfirmation: Bool {
        step == .confirmation && !isDeleting
    }

    /// `删除账号` is enabled: no store owned, `DELETE` typed, nothing running.
    var canDelete: Bool {
        acceptsConfirmation && ProfileRules.confirmsAccountDeletion(confirmation)
    }

    /// The web site for `去网页转移店主`.
    var siteURL: URL {
        environment.siteURL
    }

    // MARK: - Step 2

    /// `.task`: the first read only.
    func appear() async {
        guard ownedStores.value == nil, !ownedStores.isLoading else { return }
        await load()
    }

    /// `GET /me` for the stores the account owns (also pull to refresh, Retry, and after the web closes).
    func load() async {
        ownedStores = ownedStores.reloading
        do {
            let me = try await accountClient.me()
            ownedStores = .loaded(ProfileRules.ownedStores(in: me))
        } catch {
            ownedStores = ownedStores.failing(error)
        }
    }

    /// `去网页转移店主`: the web's store settings, where ownership is transferred.
    func transferOwnership(of store: OwnedStore) {
        accountMayHaveChanged = true
        webPage = .storeSettings(storeID: store.id)
    }

    /// Safari closed: the ownership may have moved, so the list is read again.
    func webClosed() async {
        webPage = nil
        await load()
    }

    /// `删除这家店`: opens the store's deletion sheet.
    func requestDeletion(of store: OwnedStore) {
        storeToDelete = store
    }

    /// The sheet's deletion may or may not have run.
    func storeDeletionUnconfirmed() {
        accountMayHaveChanged = true
        ownedStoresMayHaveChanged = true
    }

    /// The sheet closed. After an unconfirmed deletion nobody else can tell whether the store is still there, and a
    /// store that is gone would keep `删除账号` disabled.
    func storeSheetClosed() async {
        guard ownedStoresMayHaveChanged else { return }
        ownedStoresMayHaveChanged = false
        await load()
    }

    /// The sheet deleted the store: it leaves the list.
    func storeDeleted(_ store: OwnedStore) {
        accountMayHaveChanged = true
        ownedStoresMayHaveChanged = false
        storeToDelete = nil
        if var stores = ownedStores.value {
            stores.removeAll { $0.id == store.id }
            ownedStores = .loaded(stores)
        }
        if ownedStores.value?.isEmpty == true { ownershipNotice = nil }
        toasts.show(tr("「%@」已删除", store.name), style: .success)
    }

    // MARK: - Steps 3–5

    /// `删除账号` (or `重试` after an unconfirmed attempt).
    func deleteAccount() async {
        guard canDelete else { return }
        let retrying = uncertainty != nil
        isDeleting = true
        uncertainty = nil
        ownershipNotice = nil
        let key = key
        let outcome = await WriteOutcome.perform { try await accountClient.deleteAccount(key) }
        isDeleting = false
        switch outcome {
        case .succeeded:
            await finish()
        case let .uncertain(error):
            if !error.isCancellation { uncertainty = error }
        case let .failed(error):
            // The unconfirmed attempt had deleted the account, so its session no longer exists.
            if retrying, error.kind == .unauthorized { return await finish() }
            self.key = IdempotencyKey(uuid: uuid())
            await refused(error)
        }
    }

    /// The page came on screen, or is back from Safari or the store sheet. Deleting or handing over the open store ends
    /// its session on the server; the app must not leave the store, and this flow with it, before the flow is done.
    func enter(_ actions: AppActions) {
        appActions = actions
        _ = actions.holdStore(true)
    }

    /// The flow is left without deleting the account: after a store deletion (an unconfirmed one too), a visit to the
    /// web, or an account re-read the app put off meanwhile, the account is read again, so the app leaves a deleted
    /// store, follows a changed role and lists the stores that are left.
    func leave() async {
        let isReloadPutOff = appActions.holdStore(false)
        guard !isDeleted, accountMayHaveChanged || isReloadPutOff else { return }
        accountMayHaveChanged = false
        _ = await appActions.reloadAccount()
    }

    /// Step 5: AppFeature clears the keychain, Firebase and Safari's web login and shows `账号已删除` on the sign-in
    /// page.
    private func finish() async {
        isDeleted = true
        await appActions.signOut(tr("账号已删除"))
    }

    /// Step 4's refusals: 409 `ACCOUNT_OWNS_STORE` goes back to step 2 with the server's list (read again when it
    /// has none) and clears the typed word; 409 `ACCOUNT_CHANGED` asks to try again; anything else shows the reason.
    private func refused(_ error: AppError) async {
        switch error.code {
        case ProfileErrorCode.accountOwnsStore:
            ownershipNotice = error.displayMessage
            confirmation = ""
            if let data = error.latestResourceData,
               let latest = try? MNJSON.decoder.decode(AccountOwnedStores.self, from: data),
               !latest.stores.isEmpty {
                ownedStores = .loaded(latest.stores.map { OwnedStore(id: $0.id, name: $0.name) })
            } else {
                await load()
            }
        case ProfileErrorCode.accountChanged:
            toasts.show(tr("账号资料已被修改，请重试"), style: .error)
        default:
            toasts.show(error)
        }
    }
}
