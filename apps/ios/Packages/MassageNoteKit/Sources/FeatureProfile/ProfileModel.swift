import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// The pages the 我的 tab pushes.
enum ProfileRoute: Hashable, Sendable {
    /// `姓名`: `PATCH /me/profile`.
    case name
    /// `修改密码` / `首次设置密码`: `PATCH /me/password`.
    case password
    /// `加入其他店铺`: FeatureStoreAccess's join page (tech spec 9.3).
    case joinStore
    /// `AI 助手数据共享`: what the assistant sends to other companies, and `撤回同意`.
    case assistantConsent
    /// `删除账号`: the deletion flow (tech spec 9.13 steps 1–5).
    case deleteAccount
}

/// The 我的 tab (tech spec 9.13, design doc 6), ported from apps/web/app/profile/profile-page-client.tsx and
/// profile-stores.tsx: `GET /me` when the page opens, the store list, the pushed account pages, sign-out of this
/// device and of every session (tech spec 7.5). It does not re-read on realtime changes (tech spec 8.4).
@MainActor
@Observable
final class ProfileModel {
    /// A session write in progress.
    enum SessionAction: Equatable, Sendable {
        /// `DELETE /auth/session`.
        case signingOut
        /// `DELETE /auth/sessions`.
        case revokingAll
    }

    /// `GET /me`: names, phone and password flag. Its memberships go to the open store (`load()`).
    private(set) var account: Loadable<MeResponse> = .idle
    /// The pushed pages.
    var path: [ProfileRoute] = []
    /// The web page shown in Safari, if any.
    var webPage: WebPage?
    /// Which session write is running; the session rows are disabled meanwhile.
    private(set) var sessionAction: SessionAction?
    /// The `撤销全部会话` confirmation.
    var isRevokeConfirmationPresented = false
    /// `撤销全部会话` may or may not have run: offer it again with the same key (tech spec 7.6).
    private(set) var revokeUncertainty: AppError?
    /// The store being opened from the list; the other rows wait.
    private(set) var switchingStoreID: String?
    /// Whether this person lets the assistant send questions, store records and recordings to other companies in any
    /// store of the account (`AssistantConsent`): `撤回同意` takes back all of them.
    private(set) var hasAssistantConsent = false

    /// AppFeature's actions; the view hands them over when it appears.
    @ObservationIgnored var appActions: AppActions = .noop

    /// The open store, which holds the account's list of stores for every switcher.
    @ObservationIgnored private let context: StoreContext
    @ObservationIgnored private let toasts: ToastCenter
    /// One key per `撤销全部会话` confirmation; reused for the retry of an unconfirmed attempt.
    @ObservationIgnored private var revokeKey: IdempotencyKey

    @ObservationIgnored @Dependency(\.accountClient) private var accountClient
    @ObservationIgnored @Dependency(\.apiEnvironment) private var environment
    @ObservationIgnored @Dependency(\.assistantConsent) private var assistantConsent
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    init(context: StoreContext, toasts: ToastCenter) {
        @Dependency(\.uuid) var uuid
        self.context = context
        self.toasts = toasts
        revokeKey = IdempotencyKey(uuid: uuid())
        readAssistantConsent()
    }

    // MARK: - Reading

    /// `.task`: reads the account the first time the page shows (and after a failed read), not on every return
    /// from a pushed page. The assistant's consent is read every time, because it is given in another tab.
    func appear() async {
        readAssistantConsent()
        guard account.value == nil, !account.isLoading else { return }
        await load()
    }

    /// `GET /me` (also pull to refresh and Retry). The open store takes the list of stores, so the board's switcher and
    /// a switch from either page use it too.
    func load() async {
        account = account.reloading
        do {
            let me = try await accountClient.me()
            context.updateMemberships(me.memberships)
            account = .loaded(me)
        } catch {
            account = account.failing(error)
        }
    }

    /// The account's stores other than the open one. The list is the open store's, so it also follows the reads
    /// AppFeature makes, such as the one after a store was deleted in the account deletion flow.
    var otherMemberships: [MembershipSummary] {
        context.otherMemberships
    }

    /// The name `加入其他店铺` suggests: the account's first name (tech spec 9.3 step 2).
    var joinDisplayName: String {
        ProfileRules.trimmedName(account.value?.firstName ?? "")
    }

    /// The state shown beside `AI 助手数据共享`. An answer to an older text reads `未同意`: the assistant asks again.
    var assistantConsentText: String {
        hasAssistantConsent ? tr("已同意") : tr("未同意")
    }

    /// The current app language, shown beside `语言` (tech spec 11.4).
    var languageName: String {
        MNStrings.isChinese ? tr("简体中文") : "English"
    }

    /// `1.0.0 (12)`: `CFBundleShortVersionString` and `CFBundleVersion`.
    var versionText: String {
        "\(environment.appVersion) (\(environment.buildNumber))"
    }

    /// The web site the help, privacy and store settings pages live on.
    var siteURL: URL {
        environment.siteURL
    }

    // MARK: - Navigation

    func open(_ route: ProfileRoute) {
        path.append(route)
    }

    func open(_ page: WebPage) {
        webPage = page
    }

    /// Another store: AppFeature rebuilds the tab bar for it (and this page with it).
    func switchStore(to membership: MembershipSummary) async {
        guard switchingStoreID == nil else { return }
        switchingStoreID = membership.store.id
        await appActions.switchStore(membership.store.id)
        switchingStoreID = nil
    }

    /// The name page saved: the page shows the saved names and goes back.
    func nameSaved(_ name: ProfileName) {
        if var me = account.value {
            me.firstName = name.firstName
            me.lastName = name.lastName
            me.needsProfile = (name.firstName ?? "").isEmpty || (name.lastName ?? "").isEmpty
            account = .loaded(me)
        }
        toasts.show(tr("个人资料已保存"), style: .success)
        close(.name)
    }

    /// The password page saved: `修改密码` from now on.
    func passwordSaved(_ response: UpdatePasswordResponse) {
        if var me = account.value {
            me.hasPassword = response.hasPassword
            account = .loaded(me)
        }
        toasts.show(tr("密码已更新"), style: .success)
        close(.password)
    }

    private func close(_ route: ProfileRoute) {
        if let index = path.lastIndex(of: route) { path.removeSubrange(index...) }
    }

    // MARK: - The assistant's consent (App Review Guideline 5.1.2(i))

    /// What this member answered in the 助手 tab.
    func readAssistantConsent() {
        hasAssistantConsent = accountMembershipIDs.contains { assistantConsent.isGiven(by: $0) }
    }

    private var accountMembershipIDs: Set<String> {
        Set(context.memberships.map(\.id) + [context.membershipID])
    }

    /// `撤回同意`: the assistant asks again before the next question or recording. Nothing is asked first, because the
    /// member loses nothing by it. It counts for every store of the account: the page does not say that each store was
    /// asked for its own, so nobody may be left with a consent they believe is withdrawn.
    func withdrawAssistantConsent() {
        for membershipID in accountMembershipIDs {
            assistantConsent.withdraw(by: membershipID)
        }
        readAssistantConsent()
    }

    // MARK: - Sessions (tech spec 7.5)

    /// `退出本设备`: `DELETE /auth/session`, whose failure is ignored (the web's `.finally`), then the local sign-out.
    func signOut() async {
        guard sessionAction == nil else { return }
        sessionAction = .signingOut
        let key = IdempotencyKey(uuid: uuid())
        _ = try? await accountClient.signOut(key)
        await appActions.signOut(nil)
        sessionAction = nil
    }

    /// `撤销全部会话` was tapped: ask first, with a fresh key for this confirmation.
    func requestRevokeAll() {
        guard sessionAction == nil else { return }
        revokeKey = IdempotencyKey(uuid: uuid())
        revokeUncertainty = nil
        isRevokeConfirmationPresented = true
    }

    /// Confirmed (or `重试` after an unconfirmed attempt): `DELETE /auth/sessions`, then the local sign-out. A refusal
    /// keeps this device signed in, because the other sessions may still be valid.
    func revokeAll() async {
        guard sessionAction == nil else { return }
        sessionAction = .revokingAll
        revokeUncertainty = nil
        let key = revokeKey
        let outcome = await WriteOutcome.perform { try await accountClient.revokeAll(key) }
        sessionAction = nil
        switch outcome {
        case .succeeded:
            await appActions.signOut(tr("已退出所有设备"))
        case let .uncertain(error):
            if !error.isCancellation { revokeUncertainty = error }
        case let .failed(error):
            revokeKey = IdempotencyKey(uuid: uuid())
            toasts.show(error)
        }
    }

    /// The unconfirmed-attempt alert was closed without retrying.
    func dismissRevokeUncertainty() {
        revokeUncertainty = nil
    }
}
