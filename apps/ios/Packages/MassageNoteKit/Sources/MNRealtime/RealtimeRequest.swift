import Foundation
import MNNetworking

/// The upgrade request for `/stores/{id}/events` (tech spec 8.1), fixed when the engine decides to connect.
struct RealtimeRequest {
    var storeID: String
    /// Sent as `?revision=` when known, so an unchanged store answers `store.synced`.
    var revision: Int?
    var environment: APIEnvironment
    /// The device time and zone for `X-Device-Time` and `X-Device-Timezone`.
    var now: Date
    var timeZone: TimeZone

    /// The socket URL, the standard headers and `Authorization` when signed in. No `Origin` and no cookies: the
    /// Worker authenticates a native socket by `Authorization` alone.
    func urlRequest(token: String?) -> URLRequest {
        var request = URLRequest(url: environment.realtimeURL(storeID: storeID, revision: revision))
        request.cachePolicy = .reloadIgnoringLocalCacheData
        for (name, value) in StandardHeaders.values(environment: environment, now: now, timeZone: timeZone) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let token {
            request.setValue(StandardHeaders.bearer(token), forHTTPHeaderField: StandardHeaders.authorization)
        }
        return request
    }
}
