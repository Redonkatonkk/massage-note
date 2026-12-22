import Dependencies
@testable import FeatureAuth
import Foundation
import MNAuth
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Testing

/// The four sign-in paths of tech spec 7.4 and the local test login, step by step.
struct AuthFlowModelTests {
    let spy = AuthSpy()

    // MARK: Phone page

    @Test func `an incomplete number shows the error under the phone field and asks nothing`() async {
        let model = spy.flow()
        model.phoneText = "(202) 555-01"

        await model.continueWithPhone()

        #expect(model.errorMessage(for: .phone) == tr("请输入完整的 10 位美国手机号码"))
        #expect(spy.accountStatusInputs.value.isEmpty)
        #expect(model.path.isEmpty)
    }

    @Test func `the phone field keeps plus one out and formats ten digits as they are typed or pasted`() {
        let model = spy.flow()

        model.phoneText = "+1 (202) 555-0123"
        model.edited(.phone)
        #expect(model.phoneText == "(202) 555-0123")
        #expect(model.phoneDisplay == "+1 (202) 555-0123")

        model.phoneText = "2025550123999"
        model.edited(.phone)
        #expect(model.phoneText == "(202) 555-0123")

        model.phoneText = "2025"
        model.edited(.phone)
        #expect(model.phoneText == "(202) 5")
    }

    @Test func `editing a field clears the error`() async {
        let model = spy.flow()
        model.phoneText = "202"
        await model.continueWithPhone()
        #expect(model.error != nil)

        model.phoneText = "2025"
        model.edited(.phone)

        #expect(model.error == nil)
    }

    @Test func `the phone page's privacy policy opens on the site root`() {
        #expect(PrivacyPolicyLink.url(site: spy.flow().siteURL).absoluteString == "https://example.test/privacy")
    }

    // MARK: New number

    @Test func `a new number gets a code, then the registration page, then a session with the registration`() async {
        spy.status.setValue(AccountStatus(exists: false, hasPassword: false))
        let model = spy.flow()
        model.phoneText = Sample.phoneText

        await model.continueWithPhone()
        #expect(spy.accountStatusInputs.value == [AccountStatusInput(phoneE164: Sample.phoneE164)])
        #expect(spy.sentCodes.value == [.init(phoneE164: Sample.phoneE164, languageCode: MNStrings.apiLocale)])
        #expect(model.path == [.code])
        #expect(model.codeSentAt == Sample.now)

        model.code = "123456"
        await model.verifyCode()
        #expect(spy.verifiedCodes.value == [.init(verificationID: "verification-1", code: "123456")])
        #expect(model.path == [.register])
        #expect(spy.sessionInputs.value.isEmpty)

        model.firstName = "  Mei "
        model.lastName = "Lin"
        model.newPassword = "password-1"
        model.passwordAgain = "password-1"
        await model.finishRegistration()

        #expect(spy.idTokenRequests.value == [false])
        #expect(spy.sessionInputs.value == [
            AppSessionInput(
                idToken: "fresh-id-token",
                registration: .init(firstName: "Mei", lastName: "Lin", password: "password-1"),
            ),
        ])
        #expect(spy.stored.value == [StoredSession(Sample.session)])
        #expect(spy.reloads.value == 1)
        #expect(model.error == nil)
        #expect(!model.isBusy)
    }

    @Test func `registration checks the names and the password twice before asking anything`() async {
        spy.status.setValue(AccountStatus(exists: false, hasPassword: false))
        let model = await signedInByCode()

        model.firstName = " "
        model.lastName = "Lin"
        await model.finishRegistration()
        #expect(model.errorMessage(for: .firstName) == tr("请填写完整姓名"))

        model.firstName = "Mei"
        model.lastName = ""
        await model.finishRegistration()
        #expect(model.errorMessage(for: .lastName) == tr("请填写完整姓名"))

        model.lastName = "Lin"
        model.newPassword = "short"
        await model.finishRegistration()
        #expect(model.errorMessage(for: .newPassword) == tr("密码必须为 8 至 72 个字符"))

        model.newPassword = "password-1"
        model.passwordAgain = "password-2"
        await model.finishRegistration()
        #expect(model.errorMessage(for: .passwordAgain) == tr("两次输入的密码不一致"))

        #expect(spy.idTokenRequests.value.isEmpty)
        #expect(spy.sessionInputs.value.isEmpty)
    }

    @Test func `registration falls back to the verified ID token when Firebase has no current user`() async {
        spy.status.setValue(AccountStatus(exists: false, hasPassword: false))
        spy.currentIDToken.setValue(nil)
        let model = await signedInByCode()
        model.firstName = "Mei"
        model.lastName = "Lin"
        model.newPassword = "password-1"
        model.passwordAgain = "password-1"

        await model.finishRegistration()

        #expect(spy.sessionInputs.value.map(\.idToken) == ["code-id-token"])
        #expect(spy.reloads.value == 1)
    }

    @Test func `a Firebase sign-in that is gone sends the registration back to the phone page`() async {
        spy.status.setValue(AccountStatus(exists: false, hasPassword: false))
        let model = await signedInByCode()
        model.firstName = "Mei"
        model.lastName = "Lin"
        model.newPassword = "password-1"
        model.passwordAgain = "password-1"
        spy.fail(.currentIDToken, with: AppError(kind: .unauthorized, code: "FIREBASE_USER_TOKEN_EXPIRED"))

        await model.finishRegistration()

        #expect(model.path.isEmpty)
        #expect(model.phoneText == Sample.phoneText)
        #expect(model.errorMessage(for: .phone) == tr("验证码已失效，请重新发送"))
        #expect(spy.sessionInputs.value.isEmpty)
        #expect(!model.isBusy)
    }

    @Test func `an offline Firebase before the registration keeps the page and shows its text above the button`() async {
        spy.status.setValue(AccountStatus(exists: false, hasPassword: false))
        let model = await signedInByCode()
        model.firstName = "Mei"
        model.lastName = "Lin"
        model.newPassword = "password-1"
        model.passwordAgain = "password-1"
        spy.fail(.currentIDToken, with: AppError(kind: .network, code: "FIREBASE_NETWORK_REQUEST_FAILED"))

        await model.finishRegistration()
        #expect(model.path == [.register])
        #expect(model.errorMessage(for: .form) == tr("网络连接失败，请检查网络后重试"))
        #expect(spy.sessionInputs.value.isEmpty)

        await model.finishRegistration()
        #expect(spy.sessionInputs.value.map(\.idToken) == ["fresh-id-token"])
        #expect(spy.reloads.value == 1)
    }

    @Test func `names are capped at fifty characters as they are typed`() {
        let model = spy.flow()
        model.firstName = String(repeating: "a", count: 60)
        model.edited(.firstName)
        #expect(model.firstName.count == 50)
    }

    // MARK: Password

    @Test func `an account with a password signs in with it through a Firebase custom token`() async {
        let model = spy.flow()
        model.phoneText = Sample.phoneText

        await model.continueWithPhone()
        #expect(model.path == [.password])
        #expect(spy.sentCodes.value.isEmpty)

        model.password = "password-1"
        await model.signInWithPassword()

        #expect(spy.passwordInputs.value == [PasswordLoginInput(phoneE164: Sample.phoneE164, password: "password-1")])
        #expect(spy.customTokens.value == ["custom-token"])
        #expect(spy.sessionInputs.value == [AppSessionInput(idToken: "custom-id-token")])
        #expect(spy.stored.value == [StoredSession(Sample.session)])
        #expect(spy.reloads.value == 1)
    }

    @Test func `a password outside 8 to 72 characters is refused before asking the server`() async {
        let model = await onPasswordPage()

        model.password = "1234567"
        await model.signInWithPassword()
        #expect(model.errorMessage(for: .password) == tr("请输入 8 至 72 个字符的密码"))

        model.password = String(repeating: "x", count: 73)
        await model.signInWithPassword()
        #expect(model.errorMessage(for: .password) == tr("请输入 8 至 72 个字符的密码"))
        #expect(spy.passwordInputs.value.isEmpty)
    }

    // MARK: SMS code for an account with a password

    @Test func `the password page can switch to a code, which signs in without a form`() async {
        let model = await onPasswordPage()

        await model.useCode()
        #expect(model.path == [.password, .code])
        #expect(spy.sentCodes.value.count == 1)

        model.code = "654321"
        await model.verifyCode()

        #expect(spy.sessionInputs.value == [AppSessionInput(idToken: "code-id-token")])
        #expect(spy.stored.value == [StoredSession(Sample.session)])
        #expect(spy.reloads.value == 1)
    }

    @Test func `going back and asking for a code again within a minute reuses the code already sent`() async {
        let model = await onPasswordPage()
        await model.useCode()
        model.setPath([.password])
        spy.advance(seconds: 30)

        await model.useCode()

        #expect(model.path == [.password, .code])
        #expect(spy.sentCodes.value.count == 1)
    }

    @Test func `a verified code whose session failed retries the session only`() async {
        let model = await onPasswordPage()
        await model.useCode()
        spy.fail(.createAppSession, with: Sample.networkError)
        model.code = "654321"

        await model.verifyCode()
        #expect(model.errorMessage(for: .code) == tr("验证码已通过，但登录服务连接失败，请重试"))
        #expect(spy.stored.value.isEmpty)

        await model.verifyCode()
        #expect(spy.verifiedCodes.value.count == 1)
        #expect(spy.sessionInputs.value.count == 2)
        #expect(spy.stored.value == [StoredSession(Sample.session)])
        #expect(spy.reloads.value == 1)
    }

    // MARK: Old account without a password

    @Test func `an old account without a password verifies a code, then sets a password`() async {
        spy.status.setValue(AccountStatus(exists: true, hasPassword: false))
        let model = spy.flow()
        model.phoneText = Sample.phoneText

        await model.continueWithPhone()
        #expect(model.path == [.code])
        #expect(model.needsPasswordSetup)

        model.code = "123456"
        await model.verifyCode()
        #expect(model.path == [.setupPassword])
        #expect(spy.sessionInputs.value.isEmpty)

        model.newPassword = "password-1"
        model.passwordAgain = "password-1"
        await model.finishPasswordSetup()

        #expect(spy.idTokenRequests.value == [false])
        #expect(spy.sessionInputs.value == [AppSessionInput(idToken: "fresh-id-token", passwordSetup: .init(password: "password-1"))])
        #expect(spy.stored.value == [StoredSession(Sample.session)])
        #expect(spy.reloads.value == 1)
    }

    @Test func `the server can still ask for a password setup, which opens that page`() async {
        let model = await onPasswordPage()
        await model.useCode()
        spy.fail(.createAppSession, with: AppError(kind: .validation, code: "PASSWORD_SETUP_REQUIRED", message: "此老账号尚未设置密码，请先设置登录密码"))
        model.code = "654321"

        await model.verifyCode()
        #expect(model.path == [.password, .setupPassword])
        #expect(model.error == nil)

        model.newPassword = "password-1"
        model.passwordAgain = "password-1"
        await model.finishPasswordSetup()
        #expect(spy.sessionInputs.value.last == AppSessionInput(idToken: "fresh-id-token", passwordSetup: .init(password: "password-1")))
        #expect(spy.reloads.value == 1)
    }

    @Test func `the server can still ask for a registration, which opens that page`() async {
        let model = await onPasswordPage()
        await model.useCode()
        spy.fail(.createAppSession, with: AppError(kind: .validation, code: "REGISTRATION_REQUIRED", message: "首次注册需要填写姓名并设置密码"))
        model.code = "654321"

        await model.verifyCode()

        #expect(model.path == [.password, .register])
        #expect(model.error == nil)
        #expect(spy.stored.value.isEmpty)
    }

    // MARK: Local test login

    @Test func `the local test login stores a development session for the typed number`() async {
        let model = spy.flow(devAuthEnabled: true)
        #expect(model.showsDevelopmentSignIn)
        model.phoneText = Sample.phoneText

        await model.developmentSignIn()

        #expect(spy.developmentInputs.value == [AppDevSessionInput(phoneE164: Sample.phoneE164)])
        #expect(spy.stored.value == [StoredSession(
            token: "development-token",
            expiresAt: Sample.developmentSession.expiresAt,
            isDevelopment: true,
        )])
        #expect(spy.reloads.value == 1)
        #expect(spy.accountStatusInputs.value.isEmpty)
    }

    @Test func `release builds have no local test login`() async {
        let model = spy.flow(devAuthEnabled: false)
        model.phoneText = Sample.phoneText

        await model.developmentSignIn()

        #expect(!model.showsDevelopmentSignIn)
        #expect(spy.developmentInputs.value.isEmpty)
    }

    @Test func `the local test login checks the number and shows the server's refusal under it`() async {
        let model = spy.flow(devAuthEnabled: true)
        model.phoneText = "202"
        await model.developmentSignIn()
        #expect(model.errorMessage(for: .phone) == tr("请输入完整的 10 位美国手机号码"))

        model.phoneText = Sample.phoneText
        spy.fail(.createDevSession, with: AppError(kind: .unknown, code: "DEV_AUTH_DISABLED", message: "本地测试登录未启用"))
        await model.developmentSignIn()
        #expect(model.errorMessage(for: .phone) == "本地测试登录未启用")
        #expect(spy.stored.value.isEmpty)
    }

    // MARK: Helpers

    private func onPasswordPage() async -> AuthFlowModel {
        let model = spy.flow()
        model.phoneText = Sample.phoneText
        await model.continueWithPhone()
        return model
    }

    /// A flow whose code was verified (for the current `spy.status`).
    private func signedInByCode() async -> AuthFlowModel {
        let model = spy.flow()
        model.phoneText = Sample.phoneText
        await model.continueWithPhone()
        model.code = "123456"
        await model.verifyCode()
        return model
    }
}
