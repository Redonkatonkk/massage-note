import Foundation
import MNModels
import MNStrings

/// Headers every request carries (tech spec 7.2), shared by the API client and the realtime socket.
/// `Authorization`, `Idempotency-Key`, `X-Request-Id` and `Content-Type` are added per request.
public enum StandardHeaders {
    public static let client = "X-Massage-Note-Client"
    public static let deviceTimezone = "X-Device-Timezone"
    public static let deviceTime = "X-Device-Time"
    public static let acceptLanguage = "Accept-Language"
    public static let authorization = "Authorization"
    public static let idempotencyKey = "Idempotency-Key"
    public static let requestID = "X-Request-Id"
    public static let storeRevision = "X-Massage-Store-Revision"
    public static let weeklyDispatch = "X-Massage-Weekly-Dispatch"
    public static let serverVersion = "X-Massage-Note-Version"

    /// Client, device time zone, device time and language. `X-Device-Timezone` and
    /// `X-Device-Time` must always travel together or the server answers 400.
    public static func values(
        environment: APIEnvironment,
        now: Date,
        timeZone: TimeZone = .current,
        locale: String = MNStrings.apiLocale,
    ) -> [String: String] {
        [
            client: environment.clientHeaderValue,
            deviceTimezone: timeZone.identifier,
            deviceTime: MNJSON.formatDate(now),
            acceptLanguage: locale,
        ]
    }

    /// `Bearer <token>`
    public static func bearer(_ token: String) -> String { "Bearer \(token)" }
}
