import Alamofire
import Foundation

/// The clock, time zone and ID source every request attempt is stamped with. The live clients take them from
/// swift-dependencies (`\.date`, `\.timeZone`, `\.uuid`); tests pass fixed values.
public struct RequestClock: Sendable {
    public var now: @Sendable () -> Date
    public var timeZone: @Sendable () -> TimeZone
    public var uuid: @Sendable () -> UUID

    public init(
        now: @escaping @Sendable () -> Date,
        timeZone: @escaping @Sendable () -> TimeZone,
        uuid: @escaping @Sendable () -> UUID,
    ) {
        self.now = now
        self.timeZone = timeZone
        self.uuid = uuid
    }

    /// The system clock, the current time zone and random UUIDs.
    public static let system = RequestClock(now: { Date() }, timeZone: { .current }, uuid: { UUID() })
}

/// Sets the standard headers (tech spec 7.2) on every attempt, so a retried request carries a fresh
/// `X-Device-Time` and its own `X-Request-Id`, while the URL request (and its `Idempotency-Key`) stays the same.
struct RequestStamp: RequestAdapter {
    let environment: APIEnvironment
    let clock: RequestClock

    func adapt(
        _ urlRequest: URLRequest,
        for _: Session,
        completion: @escaping @Sendable (Result<URLRequest, any Error>) -> Void,
    ) {
        var request = urlRequest
        let headers = StandardHeaders.values(environment: environment, now: clock.now(), timeZone: clock.timeZone())
        for (name, value) in headers {
            request.setValue(value, forHTTPHeaderField: name)
        }
        request.setValue(clock.uuid().uuidString.lowercased(), forHTTPHeaderField: StandardHeaders.requestID)
        completion(.success(request))
    }
}
