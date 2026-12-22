import Dependencies
import Foundation
import MNCore
@testable import MNNetworking

/// A request as the mock server received it.
struct RecordedRequest: Sendable {
    let urlRequest: URLRequest
    let body: Data?

    var method: String { urlRequest.httpMethod ?? "" }
    /// The path below `/api/v1`, e.g. `/stores/s1/work-records`.
    var path: String { String((urlRequest.url?.path() ?? "").dropFirst("/api/v1".count)) }
    var query: String? { urlRequest.url?.query(percentEncoded: true) }

    func header(_ name: String) -> String? { urlRequest.value(forHTTPHeaderField: name) }
}

/// What the mock server answers.
struct MockResponse: Sendable {
    var status: Int
    var headers: [String: String] = [:]
    var body = Data()

    static func json(_ status: Int, _ json: String, headers: [String: String] = [:]) -> MockResponse {
        MockResponse(
            status: status,
            headers: headers.merging(["Content-Type": "application/json"]) { first, _ in first },
            body: Data(json.utf8),
        )
    }

    static func text(_ status: Int, _ text: String) -> MockResponse {
        MockResponse(status: status, headers: ["Content-Type": "text/html"], body: Data(text.utf8))
    }
}

/// An in-process HTTP server for one test, reached through `MockURLProtocol`. Each server has its own host, so
/// tests running in parallel never see each other's requests.
final class MockServer: Sendable {
    typealias Handler = @Sendable (RecordedRequest) throws -> MockResponse

    let host = "\(UUID().uuidString.lowercased()).test"
    private let handler: Handler
    private let recorded = LockIsolated<[RecordedRequest]>([])

    private static let registry = LockIsolated<[String: MockServer]>([:])

    init(_ handler: @escaping Handler) {
        self.handler = handler
        Self.registry.withValue { $0[host] = self }
    }

    var requests: [RecordedRequest] { recorded.value }

    func requests(to path: String) -> [RecordedRequest] { requests.filter { $0.path == path } }

    var baseURL: URL { URL(string: "https://\(host)/api/v1") ?? URL(fileURLWithPath: "/") }

    /// A session configuration whose requests reach this server.
    var configuration: URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MockURLProtocol.self]
        return configuration
    }

    static func server(for host: String) -> MockServer? { registry.value[host] }

    func respond(to request: URLRequest) throws -> MockResponse {
        let recordedRequest = RecordedRequest(urlRequest: request, body: Self.body(of: request))
        recorded.withValue { $0.append(recordedRequest) }
        return try handler(recordedRequest)
    }

    /// URLSession hands a protocol the body as a stream.
    private static func body(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count > 0 else { break }
            data.append(buffer, count: count)
        }
        return data
    }
}

/// Routes every request to the `MockServer` registered for its host.
final class MockURLProtocol: URLProtocol, @unchecked Sendable {
    override static func canInit(with _: URLRequest) -> Bool { true }

    override static func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url, let host = url.host(), let server = MockServer.server(for: host) else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        do {
            let response = try server.respond(to: request)
            guard let http = HTTPURLResponse(
                url: url,
                statusCode: response.status,
                httpVersion: "HTTP/1.1",
                headerFields: response.headers,
            ) else {
                client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
                return
            }
            client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: response.body)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

/// Clients wired to one mock server with a fixed clock.
struct Harness {
    static let now = Date(timeIntervalSince1970: 1_800_000_000)
    static let timeZone = TimeZone(identifier: "America/New_York") ?? .gmt

    let server: MockServer
    let events = NetworkEvents()
    let uuid = UUIDGenerator.incrementing

    init(_ handler: @escaping MockServer.Handler) {
        server = MockServer(handler)
    }

    var environment: APIEnvironment {
        APIEnvironment(baseURL: server.baseURL, appVersion: "2.3.4", devAuthEnabled: false)
    }

    var clock: RequestClock {
        let uuid = uuid
        return RequestClock(now: { Self.now }, timeZone: { Self.timeZone }, uuid: { uuid() })
    }

    func authenticated(_ credentials: SessionCredentials) -> APIClient {
        .authenticated(
            environment: environment,
            credentials: { credentials },
            events: events,
            configuration: server.configuration,
            clock: clock,
        )
    }

    func unauthenticated() -> APIClient {
        .unauthenticated(environment: environment, events: events, configuration: server.configuration, clock: clock)
    }
}

/// Session credentials backed by a variable, counting refreshes.
final class FakeCredentials: Sendable {
    let token: LockIsolated<BearerToken?>
    let refreshCount = LockIsolated(0)
    private let onRefresh: @Sendable (FakeCredentials) async throws -> String

    init(token: BearerToken?, onRefresh: @escaping @Sendable (FakeCredentials) async throws -> String) {
        self.token = LockIsolated(token)
        self.onRefresh = onRefresh
    }

    /// A refresh that stores and returns `next`.
    convenience init(token: String, refreshTo next: String, expiresAt: Date? = nil) {
        self.init(token: BearerToken(value: token, expiresAt: expiresAt)) { credentials in
            credentials.token.setValue(BearerToken(value: next, expiresAt: nil))
            return next
        }
    }

    var credentials: SessionCredentials {
        SessionCredentials(
            current: { self.token.value },
            refresh: {
                self.refreshCount.withValue { $0 += 1 }
                return try await self.onRefresh(self)
            },
        )
    }
}

struct Created: Decodable, Equatable {
    let id: String
}

extension Harness {
    /// The events published while `operation` runs. A marker event published afterwards ends the read, so a test
    /// that expects no event does not hang; pick a marker the test does not expect.
    func collectEvents(
        marker: NetworkEvent = .upgradeRequired,
        during operation: () async throws -> Void,
    ) async rethrows -> [NetworkEvent] {
        var iterator = events.events().makeAsyncIterator()
        try await operation()
        events.publish(marker)
        var received: [NetworkEvent] = []
        while let event = await iterator.next(), event != marker {
            received.append(event)
        }
        return received
    }
}
