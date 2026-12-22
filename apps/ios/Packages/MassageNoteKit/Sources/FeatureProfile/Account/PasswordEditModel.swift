import Dependencies
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// The `修改密码` / `首次设置密码` page: `PATCH /me/password` (the web's password form in profile-page-client.tsx).
/// The current password is asked for, and sent, only when the account already has one; the new one is typed twice.
@MainActor
@Observable
final class PasswordEditModel {
    /// `me.hasPassword` when the page opened.
    let hasPassword: Bool
    var currentPassword = ""
    var newPassword = ""
    var passwordAgain = ""
    private(set) var isSaving = false
    private(set) var error: AccountFieldError?
    /// What the last save sent when it may or may not have reached the server (tech spec 7.6); nil otherwise.
    private(set) var uncertainInput: UpdatePasswordInput?

    /// Called with the server's answer; the page closes.
    @ObservationIgnored var onSaved: @MainActor (UpdatePasswordResponse) -> Void = { _ in }

    /// One key per form opening; kept for the retry of an unconfirmed save, replaced after a refusal or a change.
    @ObservationIgnored private var key: IdempotencyKey
    @ObservationIgnored private let toasts: ToastCenter

    @ObservationIgnored @Dependency(\.accountClient) private var accountClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    init(hasPassword: Bool, toasts: ToastCenter) {
        @Dependency(\.uuid) var uuid
        self.hasPassword = hasPassword
        self.toasts = toasts
        key = IdempotencyKey(uuid: uuid())
    }

    /// `修改密码` or `首次设置密码`.
    var title: String {
        hasPassword ? tr("修改密码") : tr("首次设置密码")
    }

    /// The body `PATCH /me/password` receives: `currentPassword` only when the account has a password
    /// (`{ ...(me.hasPassword ? { currentPassword } : {}), newPassword }`). Passwords are sent as typed.
    var input: UpdatePasswordInput {
        UpdatePasswordInput(currentPassword: hasPassword ? currentPassword : nil, newPassword: newPassword)
    }

    /// The button retries the unconfirmed save (`重试`): the passwords are still the ones it sent.
    var offersRetry: Bool { uncertainInput != nil && uncertainInput == input }

    func errorMessage(for field: AccountField) -> String? {
        error?.field == field ? error?.message : nil
    }

    /// Typing clears a refusal; the unconfirmed-save notice stays.
    func edited() {
        if error != nil, uncertainInput == nil { error = nil }
    }

    /// The checks before anything is sent, in the order of the fields. nil when the form may be sent.
    func validationError() -> AccountFieldError? {
        if hasPassword, currentPassword.isEmpty {
            return AccountFieldError(field: .currentPassword, message: tr("请输入当前密码"))
        }
        if !ProfileRules.isValidPassword(newPassword) {
            return AccountFieldError(field: .newPassword, message: tr("密码必须为 8 至 72 个字符"))
        }
        if newPassword != passwordAgain {
            return AccountFieldError(field: .passwordAgain, message: tr("两次输入的新密码不一致"))
        }
        if hasPassword, currentPassword == newPassword {
            return AccountFieldError(field: .newPassword, message: tr("新密码不能与当前密码相同"))
        }
        return nil
    }

    /// `确认修改密码` / `设置密码` (or `重试` after an unconfirmed save).
    func save() async {
        guard !isSaving else { return }
        if let invalid = validationError() {
            error = invalid
            return
        }
        let input = input
        if let uncertainInput, uncertainInput != input { renewKey() }
        isSaving = true
        error = nil
        let key = key
        let outcome = await WriteOutcome.perform { try await accountClient.updatePassword(input, key) }
        isSaving = false
        switch outcome {
        case let .succeeded(response):
            uncertainInput = nil
            renewKey()
            currentPassword = ""
            newPassword = ""
            passwordAgain = ""
            onSaved(response)
        case let .uncertain(failure):
            if failure.isCancellation { return }
            uncertainInput = input
            error = AccountFieldError(field: .form, message: tr("网络不稳定，结果未确认"))
        case let .failed(failure):
            uncertainInput = nil
            renewKey()
            if let field = field(for: failure) {
                error = AccountFieldError(field: field, message: failure.displayMessage)
            } else {
                toasts.show(failure)
            }
        }
    }

    private func renewKey() {
        key = IdempotencyKey(uuid: uuid())
    }

    /// A wrong current password (401 `INVALID_CURRENT_PASSWORD`, mapped to `.validation`) or a field the server named
    /// shows under that field; other refusals are a toast.
    private func field(for error: AppError) -> AccountField? {
        if error.code == ProfileErrorCode.invalidCurrentPassword || error.fieldErrors["currentPassword"] != nil {
            return hasPassword ? .currentPassword : nil
        }
        if error.fieldErrors["newPassword"] != nil { return .newPassword }
        return nil
    }
}
