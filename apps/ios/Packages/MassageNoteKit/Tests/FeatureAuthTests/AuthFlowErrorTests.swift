import Dependencies
@testable import FeatureAuth
import Foundation
import MNCore
import MNModels
import MNStrings
import Testing

/// Errors on the sign-in pages (each under its field, worded like the web's `loginError`), the code page's
/// countdown, and starting over.
struct AuthFlowErrorTests {
    let spy = AuthSpy()

    @Test func `a wrong password shows the server's message under the password field`() async {
        let model = await onPasswordPage()
        spy.fail(.passwordLogin, with: AppError(kind: .validation, code: "INVALID_PHONE_OR_PASSWORD", message: "手机号码或密码不正确"))
        model.password = "password-1"

        await model.signInWithPassword()

        #expect(model.errorMessage(for: .password) == "手机号码或密码不正确")
        #expect(spy.customTokens.value.isEmpty)
        #expect(spy.stored.value.isEmpty)
        #expect(!model.isBusy)
    }

    @Test func `the rate limit after repeated wrong passwords shows the server's text as is`() async {
        let model = await onPasswordPage()
        let message = "登录尝试过于频繁，请稍后再试"
        spy.fail(.passwordLogin, with: AppError(kind: .rateLimited, code: "RATE_LIMITED", message: message))
        model.password = "password-1"

        await model.signInWithPassword()

        #expect(model.errorMessage(for: .password) == message)
    }

    @Test func `a listed Firebase code shows its text, an unlisted one the step's fallback with the code`() async {
        let model = await onCodePage()
        spy.fail(.signInWithCode, with: AppError(kind: .validation, code: "FIREBASE_INVALID_VERIFICATION_CODE"))
        model.code = "123456"
        await model.verifyCode()
        #expect(model.errorMessage(for: .code) == tr("验证码不正确，请检查后重试"))

        spy.fail(.signInWithCode, with: AppError(kind: .unknown, code: "FIREBASE_INTERNAL_ERROR"))
        await model.verifyCode()
        #expect(model.errorMessage(for: .code) == tr("%@（%@）", tr("验证码验证失败，请重试"), "FIREBASE_INTERNAL_ERROR"))
        #expect(spy.sessionInputs.value.isEmpty)
    }

    @Test func `no connection on the phone page shows the step's fallback, as the web does for a failed request`() async {
        let model = spy.flow()
        model.phoneText = Sample.phoneText
        spy.fail(.accountStatus, with: Sample.networkError)

        await model.continueWithPhone()

        #expect(model.errorMessage(for: .phone) == tr("暂时无法登录，请稍后再试"))
        #expect(model.path.isEmpty)
    }

    @Test func `a code that could not be sent from the password page shows above the button`() async {
        let model = await onPasswordPage()
        spy.fail(.sendCode, with: AppError(kind: .rateLimited, code: "FIREBASE_TOO_MANY_REQUESTS"))

        await model.useCode()

        #expect(model.errorMessage(for: .form) == tr("发送或验证次数过多，请稍后再试"))
        #expect(model.path == [.password])
    }

    @Test func `closing the reCAPTCHA page is a cancellation and shows nothing`() async {
        spy.status.setValue(AccountStatus(exists: false, hasPassword: false))
        let model = spy.flow()
        model.phoneText = Sample.phoneText
        spy.fail(.sendCode, with: AppError(kind: .unknown, code: AppError.Code.cancelled))

        await model.continueWithPhone()

        #expect(model.error == nil)
        #expect(model.path.isEmpty)
        #expect(!model.isBusy)
    }

    @Test func `a refused new password shows under the password field on the registration page`() async {
        spy.status.setValue(AccountStatus(exists: false, hasPassword: false))
        let model = await onCodePage()
        model.code = "123456"
        await model.verifyCode()
        model.firstName = "Mei"
        model.lastName = "Lin"
        model.newPassword = "password-1"
        model.passwordAgain = "password-1"
        spy.fail(.createAppSession, with: AppError(kind: .validation, code: "INVALID_PASSWORD", message: "密码必须为 8 至 72 个字符"))

        await model.finishRegistration()
        #expect(model.errorMessage(for: .newPassword) == "密码必须为 8 至 72 个字符")

        spy.fail(.createAppSession, with: Sample.networkError)
        await model.finishRegistration()
        #expect(model.errorMessage(for: .form) == tr("注册失败，请重试"))
        #expect(spy.stored.value.isEmpty)
    }

    // MARK: Code page

    @Test func `the code field keeps six digits and a wrong length is refused before Firebase`() async {
        let model = await onCodePage()

        model.code = "12a3 45678"
        model.edited(.code)
        #expect(model.code == "123456")

        model.code = "12345"
        await model.verifyCode()
        #expect(model.errorMessage(for: .code) == tr("请输入短信中的 6 位验证码"))
        #expect(spy.verifiedCodes.value.isEmpty)
    }

    @Test func `the code can be sent again only after sixty seconds`() async {
        let model = await onCodePage()
        #expect(model.resendSeconds(at: Sample.now) == 60)
        #expect(model.resendSeconds(at: Sample.now.addingTimeInterval(10)) == 50)
        #expect(model.resendSeconds(at: Sample.now.addingTimeInterval(59.5)) == 1)
        #expect(model.resendSeconds(at: Sample.now.addingTimeInterval(60)) == 0)
        #expect(model.resendTicks.count == 61)

        spy.advance(seconds: 30)
        await model.resendCode()
        #expect(spy.sentCodes.value.count == 1)

        spy.advance(seconds: 30)
        await model.resendCode()
        #expect(spy.sentCodes.value.count == 2)
        #expect(model.codeSentAt == Sample.now.addingTimeInterval(60))

        model.code = "123456"
        await model.verifyCode()
        #expect(spy.verifiedCodes.value.last?.verificationID == "verification-2")
    }

    @Test func `a code page without a sent code goes back to the phone page`() async {
        let model = withDependencies { spy.install(&$0) } operation: {
            AuthFlowModel(previewPath: [.code], phoneText: Sample.phoneText)
        }
        model.code = "123456"

        await model.verifyCode()

        #expect(model.path.isEmpty)
        #expect(model.errorMessage(for: .phone) == tr("验证码已失效，请重新发送"))
        #expect(spy.verifiedCodes.value.isEmpty)
    }

    // MARK: Starting over

    @Test func `changing the number goes back to the phone page and forgets the attempt but keeps the number`() async {
        let model = await onPasswordPage()
        model.password = "password-1"
        await model.useCode()

        model.changeNumber()

        #expect(model.path.isEmpty)
        #expect(model.phoneText == Sample.phoneText)
        #expect(model.password.isEmpty)
        #expect(model.account == nil)
        #expect(model.codeSentAt == nil)
    }

    @Test func `going back to the phone page drops a late answer of the abandoned attempt`() async {
        let (entered, enteredContinuation) = AsyncStream<Void>.makeStream()
        let (gate, gateContinuation) = AsyncStream<Void>.makeStream()
        let model = withDependencies {
            spy.install(&$0)
            $0.accountClient.accountStatus = { _ in
                enteredContinuation.yield()
                for await _ in gate { break }
                return AccountStatus(exists: true, hasPassword: true)
            }
        } operation: {
            AuthFlowModel()
        }
        model.phoneText = Sample.phoneText

        let task = Task { await model.continueWithPhone() }
        for await _ in entered { break }
        #expect(model.isBusy)
        model.changeNumber()
        gateContinuation.yield()
        await task.value

        #expect(model.path.isEmpty)
        #expect(model.account == nil)
        #expect(!model.isBusy)
    }

    // MARK: Helpers

    private func onPasswordPage() async -> AuthFlowModel {
        let model = spy.flow()
        model.phoneText = Sample.phoneText
        await model.continueWithPhone()
        return model
    }

    /// A new number on the code page (or an old one, for the current `spy.status`).
    private func onCodePage() async -> AuthFlowModel {
        if spy.status.value.hasPassword { spy.status.setValue(AccountStatus(exists: false, hasPassword: false)) }
        let model = spy.flow()
        model.phoneText = Sample.phoneText
        await model.continueWithPhone()
        return model
    }
}
