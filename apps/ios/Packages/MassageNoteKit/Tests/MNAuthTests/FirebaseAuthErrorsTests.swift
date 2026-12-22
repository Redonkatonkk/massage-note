@testable import MNAuth
import MNCore
import Testing

/// Firebase error names → `AppError`, the table of `loginError` in apps/web/app/login/login-form.tsx. The wording
/// is MNStrings' (`MNStrings.firebaseMessage(code:)`, tested in MNStringsTests).
struct FirebaseAuthErrorsTests {
    /// The codes MNStrings words. A name added here needs its message there.
    static let wordedCodes: Set<String> = [
        "FIREBASE_INVALID_PHONE_NUMBER", "FIREBASE_TOO_MANY_REQUESTS", "FIREBASE_QUOTA_EXCEEDED",
        "FIREBASE_CAPTCHA_CHECK_FAILED", "FIREBASE_INVALID_APP_CREDENTIAL", "FIREBASE_MISSING_APP_CREDENTIAL",
        "FIREBASE_APP_NOT_AUTHORIZED", "FIREBASE_OPERATION_NOT_ALLOWED", "FIREBASE_SESSION_EXPIRED",
        "FIREBASE_INVALID_VERIFICATION_CODE", "FIREBASE_NETWORK_REQUEST_FAILED", "FIREBASE_WRONG_PASSWORD",
    ]

    @Test func `every listed error has a worded code`() {
        let codes = Set(
            FirebaseAuthErrors.kinds.filter { $0.value != .unauthorized }.keys
                .map { FirebaseAuthErrors.appError(name: $0).code },
        )

        #expect(codes == Self.wordedCodes)
        #expect(FirebaseAuthErrors.notConfigured.code == "FIREBASE_NOT_CONFIGURED")
    }

    @Test func `a listed error gets its code and kind and leaves the wording to MNStrings`() {
        let wrongCode = FirebaseAuthErrors.appError(name: "ERROR_INVALID_VERIFICATION_CODE")
        let expiredCode = FirebaseAuthErrors.appError(name: "ERROR_SESSION_EXPIRED")
        let offline = FirebaseAuthErrors.appError(name: "ERROR_NETWORK_REQUEST_FAILED")
        let throttled = FirebaseAuthErrors.appError(name: "ERROR_TOO_MANY_REQUESTS")

        #expect(wrongCode == AppError(kind: .validation, code: "FIREBASE_INVALID_VERIFICATION_CODE"))
        #expect(expiredCode.code == "FIREBASE_SESSION_EXPIRED")
        #expect(offline.kind == .network)
        #expect(throttled.kind == .rateLimited)
    }

    @Test(arguments: ["ERROR_USER_TOKEN_EXPIRED", "ERROR_INVALID_USER_TOKEN", "ERROR_USER_DISABLED", "ERROR_USER_NOT_FOUND"])
    func `an expired login credential is unauthorized`(_ name: String) {
        let error = FirebaseAuthErrors.appError(name: name)

        #expect(error.kind == .unauthorized)
        #expect(error.message.isEmpty)
    }

    @Test func `an unlisted error keeps its name as the code and has no message`() {
        let error = FirebaseAuthErrors.appError(name: "ERROR_INTERNAL_ERROR")

        #expect(error == AppError(kind: .unknown, code: "FIREBASE_INTERNAL_ERROR"))
        #expect(FirebaseAuthErrors.appError(name: nil).code == "FIREBASE_ERROR")
    }

    @Test func `closing the reCAPTCHA page is a cancellation`() {
        #expect(FirebaseAuthErrors.appError(name: "ERROR_WEB_CONTEXT_CANCELLED").isCancellation)
    }
}
