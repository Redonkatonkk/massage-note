import MNCore
@testable import MNStrings
import Testing

/// `MNStrings.firebaseMessage(code:)`: the messages of `loginError` in apps/web/app/login/login-form.tsx for MNAuth's
/// Firebase codes, translated like any UI string.
struct FirebaseTextTests {
    /// MNAuth's codes for the names `loginError` lists (MNAuthTests checks the same set from its side).
    static let codes = [
        "FIREBASE_INVALID_PHONE_NUMBER", "FIREBASE_TOO_MANY_REQUESTS", "FIREBASE_QUOTA_EXCEEDED",
        "FIREBASE_CAPTCHA_CHECK_FAILED", "FIREBASE_INVALID_APP_CREDENTIAL", "FIREBASE_MISSING_APP_CREDENTIAL",
        "FIREBASE_APP_NOT_AUTHORIZED", "FIREBASE_OPERATION_NOT_ALLOWED", "FIREBASE_SESSION_EXPIRED",
        "FIREBASE_INVALID_VERIFICATION_CODE", "FIREBASE_NETWORK_REQUEST_FAILED", "FIREBASE_WRONG_PASSWORD",
    ]

    /// `loginError`'s messages, minus `auth/billing-not-enabled` (no iOS error), with the app's own words where the web
    /// asks to refresh the page or names the site.
    static let messages: Set<String> = [
        "手机号码格式不正确，请输入 10 位美国号码",
        "发送或验证次数过多，请稍后再试",
        "短信发送已达到服务限额，请稍后联系店长",
        "安全验证未通过，请重试",
        "当前 App 尚未获得手机登录授权，请联系系统管理员",
        "Firebase 尚未启用手机号码登录，请联系系统管理员",
        "验证码已过期，请重新发送",
        "验证码不正确，请检查后重试",
        "网络连接失败，请检查网络后重试",
        "密码不正确，请检查后重试",
    ]

    @Test func `every listed code has its message`() {
        let messages = inChinese { Set(Self.codes.compactMap { MNStrings.firebaseMessage(code: $0) }) }

        #expect(messages == Self.messages)
        #expect(Self.codes.allSatisfy { code in inChinese { MNStrings.firebaseMessage(code: code) } != nil })
    }

    @Test func `every message has English`() {
        inEnglish {
            for code in Self.codes + ["FIREBASE_NOT_CONFIGURED"] {
                let english = MNStrings.firebaseMessage(code: code) ?? ""
                #expect(!english.isEmpty && english.unicodeScalars.allSatisfy(\.isASCII), "\(code): \(english)")
            }
        }
    }

    @Test func `an unlisted code has no message`() {
        #expect(MNStrings.firebaseMessage(code: "FIREBASE_INTERNAL_ERROR") == nil)
    }

    @Test func `displayMessage words a Firebase error that carries no message`() {
        let error = AppError(kind: .validation, code: "FIREBASE_INVALID_VERIFICATION_CODE")

        inChinese { #expect(error.displayMessage == "验证码不正确，请检查后重试") }
        inEnglish { #expect(error.displayMessage == "The code is incorrect. Check it and try again.") }
    }
}
