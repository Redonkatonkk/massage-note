import Foundation
import MNCore
import MNModels
@testable import MNNetworking
import MNStrings
import Testing

/// What goes on the wire (tech spec 7.2, 7.3).
struct APIClientRequestTests {
    @Test func `a write carries every standard header, the session, the key and a JSON body`() async throws {
        let harness = Harness { _ in .json(201, #"{"id":"r1"}"#) }
        let session = FakeCredentials(token: "token-1", refreshTo: "unused")
        let key = IdempotencyKey(rawValue: "form-key-0000000001")

        let created: Created = try await harness.authenticated(session.credentials)
            .send(.post, "/stores/s1/work-records", body: ["note": "hi"], idempotencyKey: key)

        #expect(created == Created(id: "r1"))
        let request = try #require(harness.server.requests.first)
        #expect(request.method == "POST")
        #expect(request.path == "/stores/s1/work-records")
        #expect(request.header("X-Massage-Note-Client") == "ios/2.3.4")
        #expect(request.header("X-Device-Timezone") == "America/New_York")
        #expect(request.header("X-Device-Time") == MNJSON.formatDate(Harness.now))
        #expect(request.header("Accept-Language") == MNStrings.apiLocale)
        #expect(request.header("X-Request-Id") == "00000000-0000-0000-0000-000000000000")
        #expect(request.header("Authorization") == "Bearer token-1")
        #expect(request.header("Idempotency-Key") == "form-key-0000000001")
        #expect(request.header("Content-Type") == "application/json")
        #expect(request.header("Origin") == nil)
        #expect(request.header("Cookie") == nil)
        #expect(request.body == Data(#"{"note":"hi"}"#.utf8))
        #expect(request.urlRequest.timeoutInterval == 30)
    }

    @Test func `a read has no body headers, no key, a 15-second timeout and encodes plus signs`() async throws {
        let harness = Harness { _ in .json(200, #"{"id":"b1"}"#) }
        let session = FakeCredentials(token: "token-1", refreshTo: "unused")

        let board: Created = try await harness.authenticated(session.credentials).get(
            "/stores/s1/boards/2026-12-18",
            query: [URLQueryItem(name: "phone", value: "+1 770"), URLQueryItem(name: "dateFrom", value: "2026-12-01")],
        )

        #expect(board == Created(id: "b1"))
        let request = try #require(harness.server.requests.first)
        #expect(request.method == "GET")
        #expect(request.query == "phone=%2B1%20770&dateFrom=2026-12-01")
        #expect(request.header("Content-Type") == nil)
        #expect(request.header("Idempotency-Key") == nil)
        #expect(request.urlRequest.timeoutInterval == 15)
    }

    /// An assistant turn answers after several model calls, so its request must outlive the general 30 seconds.
    @Test func `a write and an upload can carry their own, longer timeout`() async throws {
        let harness = Harness { _ in .json(201, #"{"id":"t1"}"#) }
        let session = FakeCredentials(token: "token-1", refreshTo: "unused")
        let client = harness.authenticated(session.credentials)

        let _: Created = try await client.send(.post, "/turns", body: EmptyBody(), idempotencyKey: nil, timeout: 300)
        let _: Created = try await client.upload("/audio", data: Data([1]), contentType: "audio/wav", timeout: 60)
        let _: Created = try await client.upload("/audio", data: Data([1]), contentType: "audio/wav")

        #expect(harness.server.requests.map(\.urlRequest.timeoutInterval) == [300, 60, 30])
    }

    @Test func `the public client never sends Authorization`() async throws {
        let harness = Harness { _ in .json(200, #"{"id":"status"}"#) }

        let _: Created = try await harness.unauthenticated()
            .send(.post, "/auth/account-status", body: ["phoneE164": "+17705550450"], idempotencyKey: nil)

        let request = try #require(harness.server.requests.first)
        #expect(request.header("Authorization") == nil)
        #expect(request.header("Idempotency-Key") == nil)
        #expect(request.header("X-Massage-Note-Client") == "ios/2.3.4")
    }

    @Test func `every request gets its own request ID`() async throws {
        let harness = Harness { _ in .json(200, "{}") }
        let client = harness.unauthenticated()

        try await client.send(.post, "/auth/account-status", body: EmptyBody(), idempotencyKey: nil)
        try await client.send(.post, "/auth/account-status", body: EmptyBody(), idempotencyKey: nil)

        let ids = harness.server.requests.compactMap { $0.header("X-Request-Id") }
        #expect(ids == ["00000000-0000-0000-0000-000000000000", "00000000-0000-0000-0000-000000000001"])
        #expect(harness.server.requests.first?.body == Data("{}".utf8))
    }

    @Test func `cookies are never stored or sent`() async throws {
        let harness = Harness { _ in
            MockResponse(status: 200, headers: ["Set-Cookie": "massage_note_session=abc; Path=/"], body: Data("{}".utf8))
        }
        let client = harness.unauthenticated()

        try await client.send(.post, "/auth/password", body: EmptyBody(), idempotencyKey: nil)
        try await client.send(.post, "/auth/password", body: EmptyBody(), idempotencyKey: nil)

        #expect(harness.server.requests.count == 2)
        #expect(harness.server.requests.allSatisfy { $0.header("Cookie") == nil })
        #expect(harness.server.requests.allSatisfy { !$0.urlRequest.httpShouldHandleCookies })
    }

    @Test func `the session configuration switches off cookies and caching`() {
        let configuration = URLSessionConfiguration.default
        configuration.httpCookieStorage = .shared
        configuration.urlCache = .shared

        let hardened = HTTPTransport.harden(configuration)

        #expect(hardened.httpCookieStorage == nil)
        #expect(!hardened.httpShouldSetCookies)
        #expect(hardened.urlCache == nil)
        #expect(hardened.requestCachePolicy == .reloadIgnoringLocalCacheData)
        #expect(configuration.httpCookieStorage != nil)
    }

    @Test func `response headers are read into the response`() async throws {
        let harness = Harness { _ in
            .json(200, #"{"id":"b1"}"#, headers: [
                "X-Massage-Store-Revision": "42",
                "X-Massage-Weekly-Dispatch": "settled",
                "X-Massage-Note-Version": "2.0.18",
            ])
        }

        let response: APIResponse<Created> = try await harness.unauthenticated().getResponse("/stores/s1/boards/2026-12-18")

        #expect(response == APIResponse(body: Created(id: "b1"), storeRevision: 42, weeklyDispatchSettled: true, serverVersion: "2.0.18"))
    }

    @Test func `missing response headers leave the defaults`() async throws {
        let harness = Harness { _ in .json(200, #"{"id":"b1"}"#, headers: ["X-Massage-Weekly-Dispatch": "pending"]) }

        let response: APIResponse<Created> = try await harness.unauthenticated().getResponse("/stores/s1/boards/2026-12-18")

        #expect(response.storeRevision == nil)
        #expect(!response.weeklyDispatchSettled)
        #expect(response.serverVersion == nil)
    }

    @Test func `an empty 204 is a successful write`() async throws {
        let harness = Harness { _ in MockResponse(status: 204) }
        let session = FakeCredentials(token: "token-1", refreshTo: "unused")

        try await harness.authenticated(session.credentials)
            .send(.delete, "/auth/session", idempotencyKey: IdempotencyKey(rawValue: "delete-key-00000001"))

        #expect(harness.server.requests.first?.header("Content-Type") == nil)
    }

    @Test func `a write's query parameters go in the URL, not the path`() async throws {
        let harness = Harness { _ in MockResponse(status: 204) }
        let session = FakeCredentials(token: "token-1", refreshTo: "unused")

        try await harness.authenticated(session.credentials).send(
            .delete,
            "/stores/s1/ai/conversations/c1/previews/p1",
            query: [URLQueryItem(name: "locale", value: "en-US")],
            idempotencyKey: IdempotencyKey(rawValue: "cancel-key-00000001"),
        )

        let request = try #require(harness.server.requests.first)
        #expect(request.path == "/stores/s1/ai/conversations/c1/previews/p1")
        #expect(request.query == "locale=en-US")
        #expect(request.header("Idempotency-Key") == "cancel-key-00000001")
    }

    @Test func `a success body that does not match the model is a decoding failure`() async {
        let harness = Harness { _ in .json(200, #"{"other":1}"#) }

        let error = await #expect(throws: AppError.self) {
            let _: Created = try await harness.unauthenticated().get("/me")
        }

        #expect(error?.kind == .unknown)
        #expect(error?.code == AppError.Code.decoding)
    }

    @Test func `an upload sends the raw bytes with their content type and no key`() async throws {
        let harness = Harness { _ in .json(200, #"{"id":"text"}"#) }
        let session = FakeCredentials(token: "token-1", refreshTo: "unused")
        let audio = Data([0x52, 0x49, 0x46, 0x46])

        let result: Created = try await harness.authenticated(session.credentials)
            .upload("/stores/s1/ai/work/transcribe-segment", data: audio, contentType: "audio/wav")

        #expect(result == Created(id: "text"))
        let request = try #require(harness.server.requests.first)
        #expect(request.method == "POST")
        #expect(request.body == audio)
        #expect(request.header("Content-Type") == "audio/wav")
        #expect(request.header("Idempotency-Key") == nil)
        #expect(request.header("Authorization") == "Bearer token-1")
    }
}
