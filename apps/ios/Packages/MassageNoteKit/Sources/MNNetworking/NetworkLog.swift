import Foundation
import MNCore

/// The networking log (tech spec 7.3) on `Log.network`: method, path, status, duration and `X-Request-Id` only.
/// Never log bodies, tokens, phone numbers or query strings.
enum NetworkLog {
    /// One line per finished request. `request` is `METHOD /path` without the query. `status` is nil when no HTTP
    /// response arrived; `failure` (the local code) is logged instead.
    static func finished(_ request: String, status: Int?, failure: String?, duration: Duration, requestID: String?) {
        let milliseconds = Int(duration / .milliseconds(1))
        let statusText = status.map(String.init) ?? failure ?? "-"
        let requestID = requestID ?? "-"
        if let status, status < 400 {
            Log.network.info(
                "\(request, privacy: .public) \(statusText, privacy: .public) \(milliseconds)ms \(requestID, privacy: .public)",
            )
        } else {
            Log.network.error(
                "\(request, privacy: .public) \(statusText, privacy: .public) \(milliseconds)ms \(requestID, privacy: .public)",
            )
        }
    }

    /// A request body that could not be encoded: the type only, never the values.
    static func encodingFailed(_ type: Any.Type) {
        Log.network.error("Encoding \(String(describing: type), privacy: .public) failed")
    }

    /// Where a response stopped matching the model: the type and the key path, never the values.
    static func decodingFailed(_ type: Any.Type, error: any Error) {
        let path: String = switch error as? DecodingError {
        case let .keyNotFound(key, context): (context.codingPath + [key]).map(\.stringValue).joined(separator: ".")
        case let .typeMismatch(_, context), let .valueNotFound(_, context), let .dataCorrupted(context):
            context.codingPath.map(\.stringValue).joined(separator: ".")
        case .none: "-"
        @unknown default: "-"
        }
        Log.network.error("Decoding \(String(describing: type), privacy: .public) failed at \(path, privacy: .public)")
    }
}
