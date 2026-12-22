import Foundation

/// Every error the app shows. Network responses become this in MNNetworking (tech spec 4.8);
/// anything else goes through `AppError(_:)`. Show `displayMessage` (MNStrings) to the user.
public struct AppError: Error, Sendable, Equatable {
    public enum Kind: Sendable, Equatable {
        /// Not connected or timed out.
        case network
        /// 401 after the session refresh failed.
        case unauthorized
        /// 403
        case forbidden
        /// 409; `latestResourceData` holds the server's latest copy when it sent one.
        case conflict
        /// 400; see `fieldErrors`.
        case validation
        /// 429
        case rateLimited
        /// 503 `DATABASE_QUOTA_EXHAUSTED`.
        case servicePaused(resumesAt: Date)
        /// 426 `CLIENT_UPGRADE_REQUIRED`.
        case upgradeRequired
        /// Other 5xx.
        case server
        case unknown
    }

    public var kind: Kind
    /// The server's `code`, such as `WORK_RECORD_VERSION_CONFLICT`, or a local code from `AppError.Code`.
    public var code: String
    /// Already translated for the current language. Empty for local errors; `displayMessage` fills it in.
    public var message: String
    public var fieldErrors: [String: [String]]
    /// The latest resource as raw JSON (409 responses).
    public var latestResourceData: Data?
    /// The server's `X-Request-Id` or the one the app sent, for matching server logs.
    public var requestID: String?

    public init(
        kind: Kind,
        code: String,
        message: String = "",
        fieldErrors: [String: [String]] = [:],
        latestResourceData: Data? = nil,
        requestID: String? = nil,
    ) {
        self.kind = kind
        self.code = code
        self.message = message
        self.fieldErrors = fieldErrors
        self.latestResourceData = latestResourceData
        self.requestID = requestID
    }

    /// Wraps any error. `AppError` passes through; URL errors become `.network`; cancellation keeps
    /// the `CANCELLED` code so views can ignore it (`isCancellation`).
    public init(_ error: any Error) {
        if let error = error as? AppError {
            self = error
        } else if error is CancellationError {
            self.init(kind: .unknown, code: Code.cancelled)
        } else if let error = error as? URLError {
            self.init(kind: .network, code: error.code == .cancelled ? Code.cancelled : Code.network)
        } else {
            self.init(kind: .unknown, code: Code.unknown)
        }
    }

    public var isCancellation: Bool { code == Code.cancelled }

    /// Local error codes (server codes come from the response body).
    public enum Code {
        public static let network = "NETWORK_UNAVAILABLE"
        public static let timeout = "REQUEST_TIMEOUT"
        public static let requestFailed = "REQUEST_FAILED"
        public static let decoding = "RESPONSE_DECODING_FAILED"
        public static let cancelled = "CANCELLED"
        public static let unknown = "UNKNOWN_ERROR"
        public static let offline = "OFFLINE"
    }
}
