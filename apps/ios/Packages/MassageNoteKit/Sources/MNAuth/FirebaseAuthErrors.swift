import MNCore

/// Firebase Auth failures as `AppError` (tech spec 7.4). The table is `loginError` in
/// apps/web/app/login/login-form.tsx, keyed by the iOS SDK's error name (`FIRAuthErrorUserInfoNameKey`, `ERROR_…`)
/// instead of the web SDK's `auth/…` code.
///
/// The code is `FIREBASE_` plus the name without `ERROR_` (`ERROR_INVALID_VERIFICATION_CODE` →
/// `FIREBASE_INVALID_VERIFICATION_CODE`). The message stays empty: the wording lives in MNStrings
/// (`MNStrings.firebaseMessage(code:)`, used by `AppError.displayMessage`), because MNAuth cannot import MNStrings and
/// `AppError.message` must already be in the user's language. Keep the codes here and the cases there in step.
enum FirebaseAuthErrors {
    static let codePrefix = "FIREBASE_"

    /// Firebase is not configured (no `GoogleService-Info.plist` in the bundle). Same code as the server's.
    static let notConfigured = AppError(kind: .unknown, code: "FIREBASE_NOT_CONFIGURED")

    /// The kind of each error `loginError` lists, plus the four names that mean the Firebase sign-in is gone.
    /// Web code → iOS name: `auth/code-expired` is `ERROR_SESSION_EXPIRED`; `auth/network-request-failed` is
    /// `ERROR_NETWORK_REQUEST_FAILED`; the others keep their name. `auth/billing-not-enabled` has no iOS error.
    /// The four `.unauthorized` names are the Firebase half of `isExpiredLoginCredential` (apps/web/lib/login.ts):
    /// a session refresh cannot succeed, so MNAuth ends the session.
    static let kinds: [String: AppError.Kind] = [
        "ERROR_INVALID_PHONE_NUMBER": .validation,
        "ERROR_TOO_MANY_REQUESTS": .rateLimited,
        "ERROR_QUOTA_EXCEEDED": .rateLimited,
        "ERROR_CAPTCHA_CHECK_FAILED": .unknown,
        "ERROR_INVALID_APP_CREDENTIAL": .unknown,
        "ERROR_MISSING_APP_CREDENTIAL": .unknown,
        "ERROR_APP_NOT_AUTHORIZED": .unknown,
        "ERROR_OPERATION_NOT_ALLOWED": .unknown,
        "ERROR_SESSION_EXPIRED": .validation,
        "ERROR_INVALID_VERIFICATION_CODE": .validation,
        "ERROR_NETWORK_REQUEST_FAILED": .network,
        "ERROR_WRONG_PASSWORD": .validation,
        "ERROR_USER_TOKEN_EXPIRED": .unauthorized,
        "ERROR_INVALID_USER_TOKEN": .unauthorized,
        "ERROR_USER_DISABLED": .unauthorized,
        "ERROR_USER_NOT_FOUND": .unauthorized,
    ]

    /// The user closed the reCAPTCHA page. Reported as a cancellation (`AppError.isCancellation`) so no error shows.
    static let webContextCancelled = "ERROR_WEB_CONTEXT_CANCELLED"

    /// The `AppError` for a Firebase Auth error with this name (`FIREBASE_ERROR` when the error carried none).
    static func appError(name: String?) -> AppError {
        guard let name else { return AppError(kind: .unknown, code: codePrefix + "ERROR") }
        if name == webContextCancelled { return AppError(kind: .unknown, code: AppError.Code.cancelled) }
        let suffix = name.hasPrefix("ERROR_") ? String(name.dropFirst("ERROR_".count)) : name
        return AppError(kind: kinds[name] ?? .unknown, code: codePrefix + suffix)
    }
}
