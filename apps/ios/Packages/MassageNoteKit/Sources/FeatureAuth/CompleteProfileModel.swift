import Dependencies
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// `先填写你的姓名` for an account whose `/me` says `needsProfile` (tech spec 9.1 step 3), ported from `ProfileSetup`
/// in apps/web/app/massage-note-app.tsx. `PATCH /me/profile`, then `appActions.reloadAccount()` moves the app on.
@MainActor
@Observable
final class CompleteProfileModel {
    var firstName: String
    var lastName: String
    private(set) var isSaving = false
    private(set) var error: FieldError?
    /// What the last save sent when it may or may not have reached the server (tech spec 7.6); nil otherwise.
    private(set) var uncertainInput: UpdateProfileInput?

    /// AppFeature's actions; the view hands them over when it appears.
    @ObservationIgnored var appActions: AppActions = .noop

    /// One key per write: kept for the retry of an unconfirmed save (tech spec 7.6), replaced after a refusal, a
    /// success, or a save of a different name.
    @ObservationIgnored private var key: IdempotencyKey

    @ObservationIgnored @Dependency(\.accountClient) private var accountClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    init(me: MeResponse) {
        @Dependency(\.uuid) var uuid
        firstName = me.firstName ?? ""
        lastName = me.lastName ?? ""
        key = IdempotencyKey(uuid: uuid())
    }

    /// The last save is unconfirmed.
    var isUncertain: Bool { uncertainInput != nil }

    /// The button retries the unconfirmed save (`重试`): the names are still the ones it sent.
    var offersRetry: Bool { uncertainInput != nil && uncertainInput == input }

    func errorMessage(for field: AuthField) -> String? {
        error?.field == field ? error?.message : nil
    }

    /// Caps a name at its limit and clears a refusal, as the sign-in pages do. The unconfirmed-save notice
    /// stays: the earlier save may still have happened.
    func edited(_ field: AuthField) {
        switch field {
        case .firstName:
            let capped = AuthRules.cappedName(firstName)
            if capped != firstName { firstName = capped }
        case .lastName:
            let capped = AuthRules.cappedName(lastName)
            if capped != lastName { lastName = capped }
        default:
            break
        }
        if error != nil, !isUncertain { error = nil }
    }

    /// `保存并继续` (or `重试` after an unconfirmed save).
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
        switch outcome {
        case .succeeded:
            uncertainInput = nil
            // The page stays when the account read fails (AppFeature shows that); a later save is a new write.
            renewKey()
            _ = await appActions.reloadAccount()
        case .uncertain:
            uncertainInput = input
            fail(.form, tr("网络不稳定，结果未确认"))
        case let .failed(failure):
            uncertainInput = nil
            renewKey()
            if !failure.isCancellation { fail(field(for: failure), failure.displayMessage) }
        }
        isSaving = false
    }

    /// The names as sent: trimmed.
    private var input: UpdateProfileInput {
        UpdateProfileInput(firstName: AuthRules.trimmedName(firstName), lastName: AuthRules.trimmedName(lastName))
    }

    private func renewKey() {
        key = IdempotencyKey(uuid: uuid())
    }

    /// A refused name shows under its field when the server named it (`fieldErrors`), else above the button.
    private func field(for error: AppError) -> AuthField {
        if error.fieldErrors["firstName"] != nil { return .firstName }
        if error.fieldErrors["lastName"] != nil { return .lastName }
        return .form
    }

    private func fail(_ field: AuthField, _ message: String) {
        error = FieldError(field: field, message: message)
    }
}
