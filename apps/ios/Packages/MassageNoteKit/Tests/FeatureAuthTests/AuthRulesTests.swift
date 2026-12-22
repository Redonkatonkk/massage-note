@testable import FeatureAuth
import Foundation
import MNCore
import MNStrings
import Testing

/// The checks of tech spec 7.4 and `loginError` in apps/web/app/login/login-form.tsx.
struct AuthRulesTests {
    @Test func `passwords have 8 to 72 characters counted like JavaScript`() {
        #expect(!AuthRules.isValidPassword("1234567"))
        #expect(AuthRules.isValidPassword("12345678"))
        #expect(AuthRules.isValidPassword(String(repeating: "x", count: 72)))
        #expect(!AuthRules.isValidPassword(String(repeating: "x", count: 73)))
        // An emoji is two UTF-16 units, as `password.length` counts it on the web and the Worker.
        #expect(AuthRules.isValidPassword("1234567😀"))
        #expect(!AuthRules.isValidPassword(String(repeating: "😀", count: 37)))
    }

    @Test func `the resend countdown runs sixty whole seconds from the send`() {
        let sent = Date(timeIntervalSince1970: 1_797_000_000)
        #expect(AuthRules.resendSeconds(sentAt: nil, now: sent) == 0)
        #expect(AuthRules.resendSeconds(sentAt: sent, now: sent) == 60)
        #expect(AuthRules.resendSeconds(sentAt: sent, now: sent.addingTimeInterval(0.2)) == 60)
        #expect(AuthRules.resendSeconds(sentAt: sent, now: sent.addingTimeInterval(59.9)) == 1)
        #expect(AuthRules.resendSeconds(sentAt: sent, now: sent.addingTimeInterval(61)) == 0)
        #expect(AuthRules.resendTicks(sentAt: nil).isEmpty)
        #expect(AuthRules.resendTicks(sentAt: sent).first == sent)
        #expect(AuthRules.resendTicks(sentAt: sent).last == sent.addingTimeInterval(60))
    }

    @Test func `a new password has 8 to 72 characters and is typed the same twice`() {
        #expect(AuthRules.newPasswordError("short", again: "short") == FieldError(
            field: .newPassword,
            message: tr("密码必须为 8 至 72 个字符"),
        ))
        #expect(AuthRules.newPasswordError("password-1", again: "password-2") == FieldError(
            field: .passwordAgain,
            message: tr("两次输入的密码不一致"),
        ))
        #expect(AuthRules.newPasswordError("password-1", again: "password-1") == nil)
    }

    @Test func `a code is exactly six ASCII digits`() {
        #expect(AuthRules.isValidCode("123456"))
        #expect(!AuthRules.isValidCode("12345"))
        #expect(!AuthRules.isValidCode("1234567"))
        #expect(!AuthRules.isValidCode("12345a"))
        #expect(!AuthRules.isValidCode("１２３４５６"))
        #expect(AuthRules.codeDigits(from: "code: 123-456-789") == "123456")
    }

    @Test func `names are trimmed when sent and capped at fifty characters when typed`() {
        #expect(AuthRules.trimmedName("  Mei \n") == "Mei")
        #expect(AuthRules.cappedName(String(repeating: "名", count: 51)).count == 50)
        #expect(AuthRules.cappedName("Lin") == "Lin")
        // The server counts UTF-16 units: an emoji is two, so 25 fit.
        #expect(AuthRules.cappedName(String(repeating: "😀", count: 26)) == String(repeating: "😀", count: 25))
    }

    @Test func `the server's message wins over every other wording`() {
        let error = AppError(kind: .validation, code: "FIREBASE_INVALID_VERIFICATION_CODE", message: "服务端的提示")
        #expect(AuthRules.message(for: error, fallback: "兜底") == "服务端的提示")
    }

    @Test func `listed Firebase codes use the Firebase text, including the server's not-configured code`() {
        let wrongCode = AppError(kind: .validation, code: "FIREBASE_INVALID_VERIFICATION_CODE")
        #expect(AuthRules.message(for: wrongCode, fallback: "兜底") == tr("验证码不正确，请检查后重试"))
        let notConfigured = AppError(kind: .unknown, code: "FIREBASE_NOT_CONFIGURED")
        #expect(AuthRules.message(for: notConfigured, fallback: "兜底") == tr("手机登录尚未配置，请联系系统管理员"))
    }

    @Test func `an unlisted code shows the fallback followed by the code`() {
        let error = AppError(kind: .unknown, code: "FIREBASE_INTERNAL_ERROR")
        #expect(AuthRules.message(for: error, fallback: "注册失败，请重试") == tr("%@（%@）", "注册失败，请重试", "FIREBASE_INTERNAL_ERROR"))
        if MNStrings.isChinese {
            #expect(AuthRules.message(for: error, fallback: "注册失败，请重试") == "注册失败，请重试（FIREBASE_INTERNAL_ERROR）")
        }
    }

    @Test func `failures without a server answer show the fallback alone`() {
        for code in [AppError.Code.network, AppError.Code.timeout, AppError.Code.unknown, AppError.Code.decoding, ""] {
            #expect(AuthRules.message(for: AppError(kind: .network, code: code), fallback: "兜底") == "兜底")
        }
    }

    @Test func `a cancellation shows nothing`() {
        #expect(AuthRules.message(for: AppError(kind: .unknown, code: AppError.Code.cancelled), fallback: "兜底") == nil)
        #expect(AuthRules.message(for: AppError(CancellationError()), fallback: "兜底") == nil)
    }
}
