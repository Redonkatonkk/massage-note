import Alamofire
import Foundation
import MNCore
import MNModels
import MNStrings

/// Turns HTTP failures into `AppError` (tech spec 4.8, 7.3). The error body is
/// `{ code, messageZh, requestId, fieldErrors?, latestResource?, resumesAt? }` (`apiErrorSchema` in
/// packages/contracts/src/common.ts, `apiError` in apps/cloudflare/src/api-http.mts).
enum APIErrorMapping {
    /// 401 codes that reject what the user typed, not the session: no refresh, no sign-out, shown as `.validation`.
    static let credentialFormCodes: Set<String> = ["INVALID_CURRENT_PASSWORD", "INVALID_PHONE_OR_PASSWORD"]
    static let quotaExhaustedCode = "DATABASE_QUOTA_EXHAUSTED"
    /// Alamofire's refresh window (5 renewals per 30 seconds) is used up.
    static let refreshLimitedCode = "SESSION_REFRESH_LIMITED"
    /// The web client's text when the body has no message (apps/web/lib/api.ts).
    static let fallbackMessageZh = "请求失败，请稍后重试"

    /// The fields of a JSON error body the app reads.
    struct ErrorBody: Equatable {
        var code: String?
        var messageZh: String?
        var requestID: String?
        var fieldErrors: [String: [String]]
        var latestResource: Data?
        var resumesAt: String?

        /// nil when the body is not a JSON object.
        init?(_ data: Data?) {
            guard let data, !data.isEmpty,
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            else { return nil }
            code = object["code"] as? String
            messageZh = (object["messageZh"] as? String) ?? (object["message"] as? String)
            requestID = object["requestId"] as? String
            fieldErrors = (object["fieldErrors"] as? [String: [String]]) ?? [:]
            latestResource = object["latestResource"].flatMap { value in
                value is NSNull ? nil : try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
            }
            resumesAt = object["resumesAt"] as? String
        }
    }

    /// A non-2xx response. `requestID` is the response's `X-Request-Id` (or the one sent) when the body has none.
    /// A body that is not a JSON object (a proxy page, an empty body) is `.server` `REQUEST_FAILED` whatever the
    /// status (tech spec 7.3). A JSON object without `code` gets `REQUEST_FAILED` and the status's kind, like the web.
    static func error(status: Int, data: Data?, requestID: String?, now: Date) -> AppError {
        guard let body = ErrorBody(data) else {
            return AppError(
                kind: .server,
                code: AppError.Code.requestFailed,
                message: MNStrings.apiErrorMessage(code: AppError.Code.requestFailed, messageZh: fallbackMessageZh),
                requestID: requestID,
            )
        }
        let code = body.code ?? AppError.Code.requestFailed
        return AppError(
            kind: kind(status: status, code: code, resumesAt: body.resumesAt, now: now),
            code: code,
            message: MNStrings.apiErrorMessage(code: code, messageZh: body.messageZh ?? fallbackMessageZh),
            fieldErrors: body.fieldErrors,
            latestResourceData: body.latestResource,
            requestID: body.requestID ?? requestID,
        )
    }

    /// The kind follows the status; `DATABASE_QUOTA_EXHAUSTED` is the paused service whatever the status.
    static func kind(status: Int, code: String, resumesAt: String?, now: Date) -> AppError.Kind {
        if code == quotaExhaustedCode {
            return .servicePaused(resumesAt: resumeDate(resumesAt, now: now))
        }
        switch status {
        case 400, 413, 422: return .validation
        case 401: return credentialFormCodes.contains(code) ? .validation : .unauthorized
        case 403: return .forbidden
        case 408: return .network
        case 409: return .conflict
        case 426: return .upgradeRequired
        case 429: return .rateLimited
        case 500 ... 599: return .server
        default: return .unknown
        }
    }

    /// Whether a 401 means the session itself was rejected, so a refresh may help.
    static func rejectsSession(status: Int, code: String?) -> Bool {
        status == 401 && !credentialFormCodes.contains(code ?? "")
    }

    /// `resumesAt` when it is a valid future instant, otherwise the next 00:00 UTC (apps/web/lib/service-pause.ts).
    static func resumeDate(_ raw: String?, now: Date) -> Date {
        if let raw, let date = MNJSON.parseDate(raw), date > now { return date }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let today = calendar.startOfDay(for: now)
        return calendar.date(byAdding: .day, value: 1, to: today) ?? now.addingTimeInterval(24 * 60 * 60)
    }

    /// A failure without a usable HTTP response: no connection, timeout, cancellation, or a failed refresh.
    static func error(from error: any Error) -> AppError {
        switch error {
        case let error as AppError:
            error
        case let error as AFError:
            switch error {
            case .explicitlyCancelled:
                AppError(kind: .unknown, code: AppError.Code.cancelled)
            case let .sessionTaskFailed(underlying), let .requestAdaptationFailed(underlying):
                self.error(from: underlying)
            case let .requestRetryFailed(retryError, _):
                self.error(from: retryError)
            case .createURLRequestFailed, .invalidURL, .parameterEncodingFailed, .parameterEncoderFailed:
                AppErrorFactory.requestNotSent()
            default:
                AppError(kind: .unknown, code: AppError.Code.unknown)
            }
        case let error as AuthenticationError:
            switch error {
            case .missingCredential:
                AppErrorFactory.unauthorized()
            case .excessiveRefresh:
                // Five renewals within 30 seconds, typically ahead-of-expiry renewals failing offline. Not a
                // verdict on the session, so it must not sign the user out; the request was not sent.
                AppError(kind: .network, code: refreshLimitedCode)
            }
        case let error as URLError where error.code == .timedOut:
            AppError(kind: .network, code: AppError.Code.timeout)
        default:
            AppError(error)
        }
    }
}

/// The validation failure for a non-2xx response, carrying the body's `code` so the authenticator can tell a
/// rejected session from a rejected password.
struct HTTPStatusFailure: Error {
    let status: Int
    let code: String?
}
