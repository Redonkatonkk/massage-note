import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// Which part of the join flow the page shows (tech spec 9.3).
enum JoinStoreStep: Equatable, Sendable {
    /// `6 位店铺代码` and `查找店铺`.
    case enterCode
    /// The store the code points to, for the user to check, with the display name and `确认并提交加入申请`.
    case confirm(StoreAccessTarget)
    /// The request waits for an owner or manager: `等待店主或经理审批` and `检查审批结果`.
    case waiting(StoreAccessTarget)
    /// The account belongs to the store now. AppFeature normally replaces the page at once; this step is what stays
    /// when it could not (its `GET /me` failed), with `进入店铺` to try again.
    case joined(StoreAccessTarget)
}

/// The request or app action in progress; every control is disabled meanwhile.
enum JoinStoreAction: Equatable, Sendable {
    /// `GET /stores/resolve-code/:code`.
    case resolving
    /// `POST /stores/:storeId/join-requests`, then the switch to the store when it was matched at once.
    case joining
    /// `检查审批结果`: `appActions.reloadAccount()`.
    case checking
    /// `进入店铺`: `appActions.switchStore`.
    case entering
    /// `退出账号`: `DELETE /auth/session`, then `appActions.signOut`.
    case signingOut
}

/// Where a message shows: under the code field, under the display name field, or above the primary button.
enum JoinStoreField: Equatable, Sendable {
    case code
    case displayName
    case form
}

/// One error on the page; the web shows one at a time, and so does the app.
struct JoinStoreError: Equatable, Sendable {
    var field: JoinStoreField
    var message: String
}

/// Joining a store by its six-digit code (tech spec 9.3), ported from the join mode of
/// apps/web/app/store-access-form.tsx, `StoreSetup` in apps/web/app/massage-note-app.tsx (the waiting state) and
/// `checkApproval` in apps/web/app/profile/profile-stores.tsx. It never polls: only `检查审批结果` re-reads the
/// account.
@MainActor
@Observable
final class JoinStoreModel {
    /// The whole screen of the no-store phase (adds sign-out and the language entry), or pushed from Profile.
    let isRoot: Bool
    /// The code as typed: digits only, at most six (`codeEdited()` keeps it so).
    var code = ""
    /// Prefilled with the account's first name.
    var displayName: String
    private(set) var step: JoinStoreStep
    private(set) var running: JoinStoreAction?
    private(set) var error: JoinStoreError?
    /// `检查审批结果` found no new membership for the store.
    private(set) var approvalNotice: String?
    /// What the last join request sent when it may or may not have reached the server (tech spec 7.6); nil otherwise.
    private(set) var uncertainInput: CreateJoinRequestInput?

    /// AppFeature's actions; the view hands them over when it appears.
    @ObservationIgnored var appActions: AppActions = .noop
    /// The app's toast center; the view hands it over when it appears.
    @ObservationIgnored var toasts = ToastCenter()

    /// One key per opening of the join form (a resolved store): kept for the retry of an unconfirmed request,
    /// replaced after a refusal, a success, another store, or a request with a different name.
    @ObservationIgnored private var joinKey: IdempotencyKey

    @ObservationIgnored @Dependency(\.storeClient) private var storeClient
    @ObservationIgnored @Dependency(\.accountClient) private var accountClient
    @ObservationIgnored @Dependency(\.apiEnvironment) private var environment
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    /// - Parameter step: where the page starts; previews start later in the flow.
    init(defaultDisplayName: String, isRoot: Bool, step: JoinStoreStep = .enterCode) {
        @Dependency(\.uuid) var uuid
        self.isRoot = isRoot
        self.step = step
        displayName = JoinStoreRules.cappedDisplayName(defaultDisplayName)
        joinKey = IdempotencyKey(uuid: uuid())
    }

    var isBusy: Bool { running != nil }

    /// The web site the privacy policy lives on.
    var siteURL: URL { environment.siteURL }

    /// The last join request is unconfirmed and the name is still the one it sent: the button reads `重试` and resends
    /// it with the same key.
    var offersRetry: Bool {
        guard let uncertainInput else { return false }
        return uncertainInput == input
    }

    func errorMessage(for field: JoinStoreField) -> String? {
        error?.field == field ? error?.message : nil
    }

    // MARK: - Editing

    /// Keeps digits only, at most six, and clears the lookup's error.
    func codeEdited() {
        let digits = JoinStoreRules.codeDigits(from: code)
        if digits != code { code = digits }
        if step == .enterCode, error != nil { error = nil }
    }

    /// Caps the name at its limit and clears a refusal. The unconfirmed-request notice stays: the earlier
    /// request may still have arrived.
    func displayNameEdited() {
        let capped = JoinStoreRules.cappedDisplayName(displayName)
        if capped != displayName { displayName = capped }
        if error != nil, uncertainInput == nil { error = nil }
    }

    // MARK: - Steps

    /// `查找店铺`: `GET /stores/resolve-code/:code`, then the store's name to check. An unknown code shows
    /// `没有找到这个店铺代码` under the field; other failures show above the button, which tries again.
    func findStore() async {
        guard running == nil, step == .enterCode else { return }
        let code = code
        guard JoinStoreRules.isValidCode(code) else { return fail(.code, tr("店铺代码必须是 6 位数字")) }
        running = .resolving
        error = nil
        do {
            let target = try await storeClient.resolveCode(code)
            uncertainInput = nil
            joinKey = IdempotencyKey(uuid: uuid())
            step = .confirm(target)
        } catch {
            let failure = AppError(error)
            if !failure.isCancellation {
                fail(Self.isCodeRefusal(failure) ? .code : .form, failure.displayMessage)
            }
        }
        running = nil
    }

    /// `更换店铺代码`: back to the code field, which keeps the typed code (the web's `setResolvedStore(null)`).
    func changeCode() {
        guard running == nil else { return }
        step = .enterCode
        error = nil
        approvalNotice = nil
        uncertainInput = nil
        joinKey = IdempotencyKey(uuid: uuid())
    }

    /// `确认并提交加入申请` (or `重试` after an unconfirmed request): `POST /stores/:storeId/join-requests`.
    /// Matched at once → `appActions.switchStore`; otherwise the waiting step.
    func submitJoin() async {
        guard running == nil, case let .confirm(target) = step else { return }
        let input = input
        if let message = JoinStoreRules.displayNameError(input.displayName) { return fail(.displayName, message) }
        if let uncertainInput, uncertainInput != input { joinKey = IdempotencyKey(uuid: uuid()) }
        running = .joining
        error = nil
        let key = joinKey
        let outcome = await WriteOutcome.perform { try await storeClient.requestJoin(target.id, input, key) }
        switch outcome {
        case let .succeeded(response):
            uncertainInput = nil
            joinKey = IdempotencyKey(uuid: uuid())
            if response.autoMatched {
                await open(target)
            } else {
                step = .waiting(target)
            }
        case let .uncertain(failure):
            uncertainInput = input
            if !failure.isCancellation { fail(.form, tr("网络不稳定，结果未确认")) }
        case let .failed(failure):
            uncertainInput = nil
            joinKey = IdempotencyKey(uuid: uuid())
            await refused(failure, target: target)
        }
        running = nil
    }

    /// `检查审批结果`: re-reads `GET /me` through AppFeature and opens the store when the account now belongs to it.
    /// A failed read is AppFeature's toast; nothing is retried by itself.
    func checkApproval() async {
        guard running == nil, case let .waiting(target) = step else { return }
        running = .checking
        approvalNotice = nil
        if let account = await appActions.reloadAccount() {
            if account.memberships.contains(where: { $0.store.id == target.id }) {
                await open(target)
            } else {
                approvalNotice = tr("还没有通过审批，请稍后再检查。")
            }
        }
        running = nil
    }

    /// `进入店铺` on the joined step: opens the store again after AppFeature could not.
    func enterStore() async {
        guard running == nil, case let .joined(target) = step else { return }
        running = .entering
        await appActions.switchStore(target.id)
        running = nil
    }

    /// `退出账号` (no-store phase only): `DELETE /auth/session`, whose failure is ignored as on the web, then the
    /// local sign-out.
    func signOut() async {
        guard isRoot, running == nil else { return }
        running = .signingOut
        let key = IdempotencyKey(uuid: uuid())
        _ = try? await accountClient.signOut(key)
        await appActions.signOut(nil)
        running = nil
    }

    // MARK: - Helpers

    /// The request body: the trimmed name.
    private var input: CreateJoinRequestInput {
        CreateJoinRequestInput(displayName: JoinStoreRules.trimmedDisplayName(displayName))
    }

    /// The account is a member: show the joined step (what stays if the switch fails), then let AppFeature open the
    /// store, which replaces this page.
    private func open(_ target: StoreAccessTarget) async {
        step = .joined(target)
        await appActions.switchStore(target.id)
    }

    /// A refused join request. `ALREADY_STORE_MEMBER` (409) means the account already belongs to the store, so the
    /// store opens; a refused name shows under its field; anything else is a toast and the form stays.
    private func refused(_ failure: AppError, target: StoreAccessTarget) async {
        if failure.isCancellation { return }
        if failure.code == Self.alreadyMemberCode {
            toasts.show(failure.displayMessage)
            await open(target)
        } else if failure.fieldErrors["displayName"] != nil {
            fail(.displayName, failure.displayMessage)
        } else {
            toasts.show(failure)
        }
    }

    private func fail(_ field: JoinStoreField, _ message: String) {
        error = JoinStoreError(field: field, message: message)
    }

    /// The code itself was refused: 404 `STORE_CODE_NOT_FOUND`, or a 400 about its format.
    private static func isCodeRefusal(_ error: AppError) -> Bool {
        error.code == codeNotFoundCode || error.kind == .validation
    }

    static let codeNotFoundCode = "STORE_CODE_NOT_FOUND"
    static let alreadyMemberCode = "ALREADY_STORE_MEMBER"
}
