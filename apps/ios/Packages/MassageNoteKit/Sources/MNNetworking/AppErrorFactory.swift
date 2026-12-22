import MNCore
import MNStrings

/// Small constructors for errors raised inside the networking layer.
enum AppErrorFactory {
    /// No session, or the session could not be renewed. Same code and text as the server's 401.
    static func unauthorized() -> AppError {
        AppError(
            kind: .unauthorized,
            code: "SESSION_REQUIRED",
            message: MNStrings.apiErrorMessage(code: "SESSION_REQUIRED", messageZh: "请先登录后再继续"),
        )
    }

    /// A URL request could not be built or encoded; nothing was sent.
    static func requestNotSent() -> AppError {
        AppError(kind: .unknown, code: AppError.Code.requestFailed)
    }

    /// `.unknown` codes the app raises itself, so they carry no server verdict. Any other `.unknown` code came
    /// from a server 4xx without a more specific kind (404 `HTTP_404`, for example).
    static let localUnknownCodes: Set<String> = [
        AppError.Code.unknown, AppError.Code.decoding, AppError.Code.cancelled, AppError.Code.requestFailed,
    ]
}

public extension AppError {
    /// `SESSION_REQUIRED` as `.unauthorized`, for layers above networking that end a session
    /// without a server response (MNAuth's refresh of a development session, for example).
    static var sessionRequired: AppError { AppErrorFactory.unauthorized() }

    /// True when the server answered with a definitive 4xx about the request itself: the caller should not
    /// try the same thing again unchanged. False for network failures, timeouts (408), 5xx, answers that are not
    /// the API's JSON, the paused service, rate limits (429), the upgrade gate (426) and local errors.
    /// MNAuth uses it to decide whether a failed session refresh ends the session (tech spec 7.5 step 6).
    var isClientRejection: Bool {
        switch kind {
        case .validation, .unauthorized, .forbidden, .conflict:
            true
        case .unknown:
            !AppErrorFactory.localUnknownCodes.contains(code)
        case .network, .rateLimited, .servicePaused, .upgradeRequired, .server:
            false
        }
    }
}
