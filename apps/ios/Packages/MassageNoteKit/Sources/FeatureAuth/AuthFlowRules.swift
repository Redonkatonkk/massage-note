import Foundation
import MNCore
import MNStrings

/// The pages after the phone page (tech spec 7.4). The phone page is the root of the flow's `NavigationStack`.
enum AuthStep: Hashable, Sendable {
    case password
    case code
    case register
    case setupPassword
}

/// Where an error shows: under one field, or above the primary button (`form`) when no field caused it.
enum AuthField: Hashable, Sendable {
    case phone
    case password
    case code
    case firstName
    case lastName
    case newPassword
    case passwordAgain
    case form
}

/// One error on the page. The web shows one error at a time, and so does the App.
struct FieldError: Equatable, Sendable {
    var field: AuthField
    var message: String
}

/// The client-side checks of tech spec 7.4 and the error wording of `loginError` in
/// apps/web/app/login/login-form.tsx. The server checks everything again.
enum AuthRules {
    /// Seconds before an SMS code can be sent again (tech spec 7.4 step 5).
    static let resendInterval = 60
    /// Longest first or last name after trimming (`personNameSchema`, packages/contracts/src/user.ts).
    static let nameMaxLength = 50

    /// 8 to 72 characters, counted in UTF-16 units like the web and the Worker (`password.length`).
    static func isValidPassword(_ password: String) -> Bool {
        (8 ... 72).contains(password.utf16.count)
    }

    /// Seconds left before a code sent at `sentAt` can be sent again; 0 when it can (or none was sent).
    static func resendSeconds(sentAt: Date?, now: Date) -> Int {
        guard let sentAt else { return 0 }
        let left = Double(resendInterval) - now.timeIntervalSince(sentAt)
        return max(0, Int(left.rounded(.up)))
    }

    /// The moments the countdown changes, one a second from `sentAt` to the end, for a `TimelineView`.
    static func resendTicks(sentAt: Date?) -> [Date] {
        guard let sentAt else { return [] }
        return (0 ... resendInterval).map { sentAt.addingTimeInterval(Double($0)) }
    }

    /// The registration and set-password check (`validateNewPassword` in the web): 8 to 72 characters, typed the
    /// same twice. nil when both hold.
    static func newPasswordError(_ password: String, again: String) -> FieldError? {
        if !isValidPassword(password) { return FieldError(field: .newPassword, message: tr("密码必须为 8 至 72 个字符")) }
        if password != again { return FieldError(field: .passwordAgain, message: tr("两次输入的密码不一致")) }
        return nil
    }

    /// `^\d{6}$`.
    static func isValidCode(_ code: String) -> Bool {
        code.utf8.count == 6 && code.utf8.allSatisfy { (UInt8(ascii: "0") ... UInt8(ascii: "9")).contains($0) }
    }

    /// What the code field keeps of typed or pasted text: ASCII digits, at most six (the web's
    /// `value.replace(/\D/g, "").slice(0, 6)`).
    static func codeDigits(from text: String) -> String {
        String(String(text.unicodeScalars.filter { ("0" ... "9").contains($0) }).prefix(6))
    }

    /// A name field keeps at most 50 UTF-16 units as typed (the web's `maxLength={50}`).
    static func cappedName(_ text: String) -> String {
        text.limited(toUTF16: nameMaxLength)
    }

    /// The name as sent: surrounding white space removed.
    static func trimmedName(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The App's own codes for failures without a server answer (no connection, timeout, a response it could not
    /// read). The web's counterpart is a thrown error without `code` (a failed `fetch`), which shows the fallback alone.
    private static let localCodes: Set<String> = [
        AppError.Code.network, AppError.Code.timeout, AppError.Code.offline, AppError.Code.requestFailed,
        AppError.Code.decoding, AppError.Code.unknown,
    ]

    /// `loginError` (login-form.tsx:33-52): `displayMessage` when the server sent a message (already in the user's
    /// language, a rate limit included) or the code is a listed Firebase code (`MNStrings.firebaseMessage`); else
    /// the step's fallback, followed by `（code）` when the failure has a code worth reporting. A cancellation (the
    /// user closed the reCAPTCHA page) shows nothing: nil.
    static func message(for error: AppError, fallback: String) -> String? {
        if error.isCancellation { return nil }
        if !error.message.isEmpty || MNStrings.firebaseMessage(code: error.code) != nil {
            return error.displayMessage
        }
        if error.code.isEmpty || localCodes.contains(error.code) { return fallback }
        return tr("%@（%@）", fallback, error.code)
    }
}

/// A failure with the fallback text of the part of the step that failed, for steps whose second request has its
/// own wording (`验证码已通过，但登录服务连接失败，请重试` after a verified code).
struct LoginFailure: Error {
    var error: any Error
    var fallback: String
}
