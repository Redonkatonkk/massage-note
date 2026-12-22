import Dependencies
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// Where an error of an account form shows: under one field, or above the button (`form`).
enum AccountField: Hashable, Sendable {
    case firstName
    case lastName
    case currentPassword
    case newPassword
    case passwordAgain
    case form
}

/// One error on an account form; like the web, one at a time.
struct AccountFieldError: Equatable, Sendable {
    var field: AccountField
    var message: String
}

/// The `姓名` page: `PATCH /me/profile` with both names (the web's profile form in profile-page-client.tsx).
@MainActor
@Observable
final class NameEditModel {
    var firstName: String
    var lastName: String
    private(set) var isSaving = false
    private(set) var error: AccountFieldError?
    /// What the last save sent when it may or may not have reached the server (tech spec 7.6); nil otherwise.
    private(set) var uncertainInput: UpdateProfileInput?

    /// Called with the saved names; the page closes.
    @ObservationIgnored var onSaved: @MainActor (ProfileName) -> Void = { _ in }

    /// One key per form opening; kept for the retry of an unconfirmed save, replaced after a refusal or a change.
    @ObservationIgnored private var key: IdempotencyKey
    @ObservationIgnored private let toasts: ToastCenter

    @ObservationIgnored @Dependency(\.accountClient) private var accountClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    init(firstName: String?, lastName: String?, toasts: ToastCenter) {
        @Dependency(\.uuid) var uuid
        self.firstName = firstName ?? ""
        self.lastName = lastName ?? ""
        self.toasts = toasts
        key = IdempotencyKey(uuid: uuid())
    }

    /// The body `PATCH /me/profile` receives: both names trimmed.
    var input: UpdateProfileInput {
        UpdateProfileInput(firstName: ProfileRules.trimmedName(firstName), lastName: ProfileRules.trimmedName(lastName))
    }

    /// The button retries the unconfirmed save (`重试`): the names are still the ones it sent.
    var offersRetry: Bool { uncertainInput != nil && uncertainInput == input }

    func errorMessage(for field: AccountField) -> String? {
        error?.field == field ? error?.message : nil
    }

    /// Caps a name at its limit and clears a refusal. The unconfirmed-save notice stays: the earlier save may
    /// still have happened.
    func edited(_ field: AccountField) {
        switch field {
        case .firstName:
            let capped = ProfileRules.cappedName(firstName)
            if capped != firstName { firstName = capped }
        case .lastName:
            let capped = ProfileRules.cappedName(lastName)
            if capped != lastName { lastName = capped }
        case .currentPassword, .newPassword, .passwordAgain, .form:
            break
        }
        if error != nil, uncertainInput == nil { error = nil }
    }

    /// `保存个人资料` (or `重试` after an unconfirmed save).
    func save() async {
        guard !isSaving else { return }
        let input = input
        if input.firstName.isEmpty { return fail(.firstName, tr("请填写完整姓名")) }
        if input.lastName.isEmpty { return fail(.lastName, tr("请填写完整姓名")) }
        if let uncertainInput, uncertainInput != input { renewKey() }
        isSaving = true
        error = nil
        let key = key
        let outcome = await WriteOutcome.perform { try await accountClient.updateProfile(input, key) }
        isSaving = false
        switch outcome {
        case let .succeeded(name):
            uncertainInput = nil
            renewKey()
            onSaved(name)
        case let .uncertain(failure):
            if failure.isCancellation { return }
            uncertainInput = input
            fail(.form, tr("网络不稳定，结果未确认"))
        case let .failed(failure):
            uncertainInput = nil
            renewKey()
            if let field = field(for: failure) {
                fail(field, failure.displayMessage)
            } else {
                toasts.show(failure)
            }
        }
    }

    private func renewKey() {
        key = IdempotencyKey(uuid: uuid())
    }

    /// A refused name shows under its field when the server named it (`fieldErrors`); other refusals are a toast.
    private func field(for error: AppError) -> AccountField? {
        if error.fieldErrors["firstName"] != nil { return .firstName }
        if error.fieldErrors["lastName"] != nil { return .lastName }
        return nil
    }

    private func fail(_ field: AccountField, _ message: String) {
        error = AccountFieldError(field: field, message: message)
    }
}
