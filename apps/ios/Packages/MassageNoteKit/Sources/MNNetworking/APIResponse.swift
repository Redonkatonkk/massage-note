import Foundation

/// A successful response body with the response headers the app reads (tech spec 7.3).
public struct APIResponse<Body: Sendable>: Sendable {
    public var body: Body
    /// `X-Massage-Store-Revision`: the store revision this read saw (realtime uses it to skip its own writes).
    public var storeRevision: Int?
    /// `X-Massage-Weekly-Dispatch == "settled"`.
    public var weeklyDispatchSettled: Bool
    /// `X-Massage-Note-Version`.
    public var serverVersion: String?

    public init(body: Body, storeRevision: Int? = nil, weeklyDispatchSettled: Bool = false, serverVersion: String? = nil) {
        self.body = body
        self.storeRevision = storeRevision
        self.weeklyDispatchSettled = weeklyDispatchSettled
        self.serverVersion = serverVersion
    }

    /// The same headers with a transformed body.
    public func map<T: Sendable>(_ transform: (Body) throws -> T) rethrows -> APIResponse<T> {
        try APIResponse<T>(
            body: transform(body),
            storeRevision: storeRevision,
            weeklyDispatchSettled: weeklyDispatchSettled,
            serverVersion: serverVersion,
        )
    }
}

extension APIResponse: Equatable where Body: Equatable {}

extension APIResponse where Body == Data {
    /// Reads the app's headers from a raw response.
    init(body: Data, headers: HTTPURLResponse) {
        let revision = headers.value(forHTTPHeaderField: StandardHeaders.storeRevision)
        self.init(
            body: body,
            storeRevision: revision.flatMap { Int($0.trimmingCharacters(in: .whitespaces)) },
            weeklyDispatchSettled: headers.value(forHTTPHeaderField: StandardHeaders.weeklyDispatch) == "settled",
            serverVersion: headers.value(forHTTPHeaderField: StandardHeaders.serverVersion),
        )
    }
}
