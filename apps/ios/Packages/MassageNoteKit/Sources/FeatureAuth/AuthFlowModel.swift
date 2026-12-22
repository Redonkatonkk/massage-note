import Dependencies
import Foundation
import MNAPI
import MNAuth
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// The sign-in flow (tech spec 7.4, 9.2), ported from `LoginForm` in apps/web/app/login/login-form.tsx:
///
/// - phone → `POST /auth/account-status`
///   - account with a password → password page → `POST /auth/password` → Firebase custom token → session
///     (or `使用验证码登录` → code page → session)
///   - account without a password → code page → set-password page → session with `passwordSetup`
///   - new number → code page → registration page → session with `registration`
/// - Debug builds: `本地测试登录` → `POST /auth/app-dev-session`.
///
/// Every session goes to `authSession.store(StoredSession(response))`, then `appActions.reloadAccount()`, which
/// leaves the flow. Errors show under the field that caused them, never in an alert.
@MainActor
@Observable
final class AuthFlowModel {
    /// The request in flight, for the button titles (`正在登录…`); one at a time.
    enum Action: Equatable, Sendable {
        case continueWithPhone
        case password
        case sendCode
        case verifyCode
        case register
        case setupPassword
        case developmentSignIn
    }

    /// The pages above the phone page.
    private(set) var path: [AuthStep] = []
    /// The phone field as shown: `(470) 123-4567`, without `+1`.
    var phoneText = ""
    var password = ""
    var code = ""
    var firstName = ""
    var lastName = ""
    var newPassword = ""
    var passwordAgain = ""
    /// The account-status answer for the number being signed in.
    private(set) var account: AccountStatus?
    private(set) var running: Action?
    private(set) var error: FieldError?
    /// When the last SMS code was sent, for the 60-second resend countdown.
    private(set) var codeSentAt: Date?

    /// AppFeature's actions; the view hands them over when it appears.
    @ObservationIgnored var appActions: AppActions = .noop

    @ObservationIgnored private var verificationID: String?
    /// The ID token of a verified code, kept for the registration or password page and for retrying the session.
    @ObservationIgnored private var verifiedIDToken: String?
    /// Bumped when the user starts over, so answers of an abandoned attempt are dropped.
    @ObservationIgnored private var attempt = 0

    @ObservationIgnored @Dependency(\.accountClient) private var accountClient
    @ObservationIgnored @Dependency(\.firebaseAuth) private var firebaseAuth
    @ObservationIgnored @Dependency(\.authSession) private var authSession
    @ObservationIgnored @Dependency(\.apiEnvironment) private var environment
    @ObservationIgnored @Dependency(\.date) private var date

    init() {}

    /// A flow already on `path`, for `#Preview` blocks.
    init(previewPath path: [AuthStep], phoneText: String, account: AccountStatus? = nil, codeSentAt: Date? = nil) {
        self.path = path
        self.phoneText = phoneText
        self.account = account
        self.codeSentAt = codeSentAt
    }

    // MARK: State for the views

    var isBusy: Bool { running != nil }
    /// The local test login (Debug builds with `MNDevAuthEnabled`, tech spec 7.4).
    var showsDevelopmentSignIn: Bool { environment.devAuthEnabled }
    /// The web site the privacy policy lives on.
    var siteURL: URL { environment.siteURL }
    /// `+1 (470) 123-4567`.
    var phoneDisplay: String { "+1 " + USPhone.display(phoneText) }
    /// An existing account that has no password yet signs in by code, then sets one.
    var needsPasswordSetup: Bool { account?.exists == true && account?.hasPassword == false }

    func errorMessage(for field: AuthField) -> String? {
        error?.field == field ? error?.message : nil
    }

    /// Seconds left before `重新发送` works; 0 when it does.
    func resendSeconds(at now: Date) -> Int {
        AuthRules.resendSeconds(sentAt: codeSentAt, now: now)
    }

    /// The moments the countdown changes, for the view's `TimelineView`.
    var resendTicks: [Date] {
        AuthRules.resendTicks(sentAt: codeSentAt)
    }

    // MARK: Editing and navigation

    /// Normalizes what a field holds after an edit and clears the error, as the web does on every input.
    func edited(_ field: AuthField) {
        // Assign only real changes: an equal value would not redraw the field anyway.
        switch field {
        case .phone:
            let formatted = USPhone.display(phoneText)
            if formatted != phoneText { phoneText = formatted }
        case .code:
            let digits = AuthRules.codeDigits(from: code)
            if digits != code { code = digits }
        case .firstName:
            let capped = AuthRules.cappedName(firstName)
            if capped != firstName { firstName = capped }
        case .lastName:
            let capped = AuthRules.cappedName(lastName)
            if capped != lastName { lastName = capped }
        case .password, .newPassword, .passwordAgain, .form:
            break
        }
        if error != nil { error = nil }
    }

    /// The navigation stack's binding: going back to the phone page starts over.
    func setPath(_ newPath: [AuthStep]) {
        if newPath.isEmpty, !path.isEmpty {
            changeNumber()
        } else {
            path = newPath
            error = nil
        }
    }

    /// `修改号码`: back to the phone page with the number kept (the web's `resetPhone`).
    func changeNumber() {
        attempt += 1
        path = []
        account = nil
        running = nil
        error = nil
        code = ""
        password = ""
        newPassword = ""
        passwordAgain = ""
        codeSentAt = nil
        verificationID = nil
        verifiedIDToken = nil
    }

    // MARK: Actions

    /// Phone page `登录`: asks whether the number has an account, then opens the password page or sends a code.
    func continueWithPhone() async {
        guard !isBusy, let phone = validPhone() else { return }
        await perform(.continueWithPhone, field: .phone, fallback: tr("暂时无法登录，请稍后再试")) { attempt in
            let status = try await accountClient.accountStatus(AccountStatusInput(phoneE164: phone))
            try ensureCurrent(attempt)
            account = status
            if status.exists, status.hasPassword {
                path = [.password]
            } else {
                try await sendCode(to: phone, attempt: attempt)
                path = [.code]
            }
        }
    }

    /// Password page `密码登录`: password → Firebase custom token → ID token → session.
    func signInWithPassword() async {
        guard !isBusy, let phone = validPhone() else { return }
        guard AuthRules.isValidPassword(password) else {
            return fail(.password, tr("请输入 8 至 72 个字符的密码"))
        }
        let password = password
        await perform(.password, field: .password, fallback: tr("密码登录失败，请重试")) { attempt in
            let token = try await accountClient.passwordLogin(PasswordLoginInput(phoneE164: phone, password: password))
            let idToken = try await firebaseAuth.signInWithCustomToken(token.customToken)
            try ensureCurrent(attempt)
            try await openSession(idToken: idToken, attempt: attempt)
        }
    }

    /// Password page `使用验证码登录`. A code sent less than a minute ago is used again instead of sending another.
    func useCode() async {
        guard !isBusy, let phone = validPhone(field: .form) else { return }
        if verificationID != nil, resendSeconds(at: date.now) > 0 {
            path.append(.code)
            error = nil
            return
        }
        await perform(.sendCode, field: .form, fallback: tr("验证码发送失败，请稍后再试")) { attempt in
            try await sendCode(to: phone, attempt: attempt)
            path.append(.code)
        }
    }

    /// Code page `重新发送`, after the countdown.
    func resendCode() async {
        guard !isBusy, resendSeconds(at: date.now) == 0, let phone = validPhone(field: .code) else { return }
        await perform(.sendCode, field: .code, fallback: tr("验证码发送失败，请稍后再试")) { attempt in
            try await sendCode(to: phone, attempt: attempt)
        }
    }

    /// Code page `确认验证码`: Firebase checks the code; a new number goes on to registration, an account without a
    /// password to the set-password page, any other account straight to a session. When the code was verified but
    /// the session request failed, pressing again retries the session only (Firebase would refuse the used code).
    func verifyCode() async {
        guard !isBusy else { return }
        if verifiedIDToken == nil {
            guard AuthRules.isValidCode(code) else { return fail(.code, tr("请输入短信中的 6 位验证码")) }
            guard verificationID != nil else {
                changeNumber()
                return fail(.phone, tr("验证码已失效，请重新发送"))
            }
        }
        await perform(.verifyCode, field: .code, fallback: tr("验证码验证失败，请重试")) { attempt in
            let idToken: String
            if let verifiedIDToken {
                idToken = verifiedIDToken
            } else if let verificationID {
                idToken = try await firebaseAuth.signInWithCode(verificationID, code)
                try ensureCurrent(attempt)
                verifiedIDToken = idToken
            } else {
                return
            }
            if account?.exists != true {
                showNextStep(.register)
            } else if account?.hasPassword != true {
                showNextStep(.setupPassword)
            } else {
                do {
                    try await openSession(idToken: idToken, attempt: attempt)
                } catch {
                    throw LoginFailure(error: error, fallback: tr("验证码已通过，但登录服务连接失败，请重试"))
                }
            }
        }
    }

    /// Registration page `完成注册并登录`.
    func finishRegistration() async {
        guard !isBusy else { return }
        let first = AuthRules.trimmedName(firstName)
        let last = AuthRules.trimmedName(lastName)
        if first.isEmpty { return fail(.firstName, tr("请填写完整姓名")) }
        if last.isEmpty { return fail(.lastName, tr("请填写完整姓名")) }
        guard validateNewPassword() else { return }
        let registration = AppSessionInput.Registration(firstName: first, lastName: last, password: newPassword)
        await perform(.register, field: .form, fallback: tr("注册失败，请重试")) { attempt in
            guard let idToken = try await freshIDToken(attempt: attempt) else { return }
            try await signIn(with: AppSessionInput(idToken: idToken, registration: registration), attempt: attempt)
        }
    }

    /// Set-password page `保存密码并登录`.
    func finishPasswordSetup() async {
        guard !isBusy, validateNewPassword() else { return }
        let setup = AppSessionInput.PasswordSetup(password: newPassword)
        await perform(.setupPassword, field: .form, fallback: tr("密码设置失败，请重试")) { attempt in
            guard let idToken = try await freshIDToken(attempt: attempt) else { return }
            try await signIn(with: AppSessionInput(idToken: idToken, passwordSetup: setup), attempt: attempt)
        }
    }

    /// `本地测试登录`: the typed number signs in without Firebase (development server only).
    func developmentSignIn() async {
        guard !isBusy, showsDevelopmentSignIn, let phone = validPhone() else { return }
        await perform(.developmentSignIn, field: .phone, fallback: tr("本地测试登录失败")) { attempt in
            let response = try await accountClient.createDevSession(AppDevSessionInput(phoneE164: phone))
            try ensureCurrent(attempt)
            await finishSignIn(response)
        }
    }

    // MARK: Steps

    private func sendCode(to phone: String, attempt: Int) async throws {
        let id = try await firebaseAuth.sendCode(phone, MNStrings.apiLocale)
        try ensureCurrent(attempt)
        verificationID = id
        verifiedIDToken = nil
        codeSentAt = date.now
        code = ""
    }

    /// A verified code leads to a form: it takes the code page's place, so going back skips the used code.
    private func showNextStep(_ step: AuthStep) {
        if path.last == .code { path.removeLast() }
        path.append(step)
    }

    /// The session for a signed-in Firebase user without form data. The server may still ask for the form
    /// (`PASSWORD_SETUP_REQUIRED`, `REGISTRATION_REQUIRED`, tech spec 7.4): then that page opens instead.
    private func openSession(idToken: String, attempt: Int) async throws {
        do {
            try await signIn(with: AppSessionInput(idToken: idToken), attempt: attempt)
        } catch let caught {
            let error = AppError(caught)
            try ensureCurrent(attempt)
            switch error.code {
            case "PASSWORD_SETUP_REQUIRED":
                verifiedIDToken = idToken
                account = AccountStatus(exists: true, hasPassword: false)
                showNextStep(.setupPassword)
            case "REGISTRATION_REQUIRED":
                verifiedIDToken = idToken
                account = AccountStatus(exists: false, hasPassword: false)
                showNextStep(.register)
            default:
                throw error
            }
        }
    }

    private func signIn(with input: AppSessionInput, attempt: Int) async throws {
        let response = try await accountClient.createAppSession(input)
        try ensureCurrent(attempt)
        await finishSignIn(response)
    }

    /// Tech spec 7.4 after sign-in: keep the session, then `GET /me` through AppFeature, which leaves the flow.
    private func finishSignIn(_ response: AppSessionResponse) async {
        await authSession.store(StoredSession(response))
        _ = await appActions.reloadAccount()
    }

    /// The registration and password pages can stay open long enough for the ID token to expire, so Firebase is
    /// asked again right before submitting (tech spec 7.4); it renews the token when needed. No Firebase user falls
    /// back to the verified code's token. A Firebase sign-in that is gone (expired, disabled or deleted user: MNAuth's
    /// `.unauthorized`), or no token at all, sends the user back to the phone page to verify the number again: nil.
    private func freshIDToken(attempt: Int) async throws -> String? {
        let token: String?
        do {
            token = try await firebaseAuth.currentIDToken(false) ?? verifiedIDToken
        } catch let caught where AppError(caught).kind == .unauthorized {
            token = nil
        }
        try ensureCurrent(attempt)
        if let token { return token }
        changeNumber()
        fail(.phone, tr("验证码已失效，请重新发送"))
        return nil
    }

    // MARK: Helpers

    /// Runs one request at a time; a failure shows under `field` with `loginError`'s wording.
    private func perform(
        _ action: Action,
        field: AuthField,
        fallback: String,
        _ work: (_ attempt: Int) async throws -> Void,
    ) async {
        running = action
        error = nil
        let attempt = attempt
        do {
            try await work(attempt)
        } catch {
            guard attempt == self.attempt else { return }
            let failure = error as? LoginFailure
            let appError = AppError(failure?.error ?? error)
            if let message = AuthRules.message(for: appError, fallback: failure?.fallback ?? fallback) {
                fail(errorField(for: appError, default: field), message)
            }
        }
        if attempt == self.attempt { running = nil }
    }

    /// `INVALID_PASSWORD` belongs to the new password field on the registration and set-password pages.
    private func errorField(for error: AppError, default field: AuthField) -> AuthField {
        if error.code == "INVALID_PASSWORD", path.last == .register || path.last == .setupPassword {
            return .newPassword
        }
        return field
    }

    private func ensureCurrent(_ attempt: Int) throws {
        if attempt != self.attempt { throw CancellationError() }
    }

    private func validPhone(field: AuthField = .phone) -> String? {
        if let phone = USPhone.e164(phoneText) { return phone }
        fail(field, tr("请输入完整的 10 位美国手机号码"))
        return nil
    }

    private func validateNewPassword() -> Bool {
        error = AuthRules.newPasswordError(newPassword, again: passwordAgain)
        return error == nil
    }

    private func fail(_ field: AuthField, _ message: String) {
        error = FieldError(field: field, message: message)
    }
}
