import Foundation
import MNCore
@testable import MNNetworking
import Testing

/// 401 → refresh once → resend (tech spec 7.3, 7.5).
struct SessionRefreshTests {
    static let key = IdempotencyKey(rawValue: "record-form-key-0001")

    /// Rejects the old token, accepts any other.
    static func rejectingOldToken(_ request: RecordedRequest) -> MockResponse {
        request.header("Authorization") == "Bearer old"
            ? .json(401, #"{"code":"INVALID_SESSION","messageZh":"登录已过期，请重新登录","requestId":"r"}"#)
            : .json(201, #"{"id":"r1"}"#)
    }

    @Test func `a rejected session is refreshed once and the write is resent with the same key`() async throws {
        let harness = Harness(Self.rejectingOldToken)
        let session = FakeCredentials(token: "old", refreshTo: "new")

        let created: Created = try await harness.authenticated(session.credentials)
            .send(.post, "/stores/s1/work-records", body: ["note": "hi"], idempotencyKey: Self.key)

        #expect(created == Created(id: "r1"))
        #expect(session.refreshCount.value == 1)
        let attempts = harness.server.requests
        #expect(attempts.map { $0.header("Authorization") } == ["Bearer old", "Bearer new"])
        #expect(attempts.map { $0.header("Idempotency-Key") } == [Self.key.rawValue, Self.key.rawValue])
        #expect(attempts[0].body == attempts[1].body)
        #expect(attempts[0].header("X-Request-Id") != attempts[1].header("X-Request-Id"))
    }

    @Test func `the refresh request goes through the public client and never refreshes itself`() async {
        let harness = Harness { request in
            request.path == "/auth/app-session"
                ? .json(401, #"{"code":"INVALID_FIREBASE_TOKEN","messageZh":"验证码登录已失效，请重新登录","requestId":"r"}"#)
                : .json(401, #"{"code":"INVALID_SESSION","messageZh":"登录已过期，请重新登录","requestId":"r"}"#)
        }
        let publicClient = harness.unauthenticated()
        let session = FakeCredentials(token: BearerToken(value: "old", expiresAt: nil)) { _ in
            struct Session: Decodable { let sessionToken: String }
            let response: Session = try await publicClient.send(
                .post,
                "/auth/app-session",
                body: ["idToken": "firebase"],
                idempotencyKey: nil,
            )
            return response.sessionToken
        }

        let events = await harness.collectEvents {
            let error = await #expect(throws: AppError.self) {
                try await harness.authenticated(session.credentials).send(.post, "/stores/s1/clock-in", idempotencyKey: Self.key)
            }
            #expect(error?.kind == .unauthorized)
            #expect(error?.code == "INVALID_FIREBASE_TOKEN")
        }

        #expect(session.refreshCount.value == 1)
        let refreshes = harness.server.requests(to: "/auth/app-session")
        #expect(refreshes.count == 1)
        #expect(refreshes.first?.header("Authorization") == nil)
        #expect(harness.server.requests(to: "/stores/s1/clock-in").count == 1)
        #expect(events == [.sessionExpired])
    }

    @Test func `a second rejection after a successful refresh is not retried again`() async {
        let harness = Harness { _ in .json(401, #"{"code":"INVALID_SESSION","messageZh":"登录已过期","requestId":"r"}"#) }
        let session = FakeCredentials(token: "old", refreshTo: "new")

        let error = await #expect(throws: AppError.self) {
            let _: Created = try await harness.authenticated(session.credentials).get("/me")
        }

        #expect(error?.kind == .unauthorized)
        #expect(session.refreshCount.value == 1)
        #expect(harness.server.requests.count == 2)
    }

    @Test func `a wrong current password is a form error, not an expired session`() async {
        let harness = Harness { _ in .json(401, #"{"code":"INVALID_CURRENT_PASSWORD","messageZh":"当前密码不正确","requestId":"r"}"#) }
        let session = FakeCredentials(token: "old", refreshTo: "new")

        let events = await harness.collectEvents {
            let error = await #expect(throws: AppError.self) {
                try await harness.authenticated(session.credentials)
                    .send(.patch, "/me/password", body: ["newPassword": "password-2"], idempotencyKey: Self.key)
            }
            #expect(error?.kind == .validation)
        }

        #expect(session.refreshCount.value == 0)
        #expect(harness.server.requests.count == 1)
        #expect(events.isEmpty)
    }

    @Test func `a session close to expiry is renewed before the request`() async throws {
        let harness = Harness(Self.rejectingOldToken)
        let session = FakeCredentials(token: "old", refreshTo: "new", expiresAt: Harness.now.addingTimeInterval(3600))

        let _: Created = try await harness.authenticated(session.credentials).get("/me")

        #expect(session.refreshCount.value == 1)
        #expect(harness.server.requests.map { $0.header("Authorization") } == ["Bearer new"])
    }

    @Test func `a session far from expiry is used as is`() async throws {
        let harness = Harness(Self.rejectingOldToken)
        let session = FakeCredentials(token: "fresh", refreshTo: "unused", expiresAt: Harness.now.addingTimeInterval(72 * 3600))

        let _: Created = try await harness.authenticated(session.credentials).get("/me")

        #expect(session.refreshCount.value == 0)
        #expect(harness.server.requests.map { $0.header("Authorization") } == ["Bearer fresh"])
    }

    @Test func `concurrent rejections share one refresh`() async throws {
        let harness = Harness(Self.rejectingOldToken)
        let session = FakeCredentials(token: "old", refreshTo: "new")
        let client = harness.authenticated(session.credentials)

        async let first: Created = client.get("/stores/s1/boards/2026-12-18")
        async let second: Created = client.get("/stores/s1/catalog")
        _ = try await (first, second)

        #expect(session.refreshCount.value == 1)
    }

    @Test func `without a session nothing is sent and the session is reported expired`() async {
        let harness = Harness { _ in .json(200, "{}") }

        let events = await harness.collectEvents {
            let error = await #expect(throws: AppError.self) {
                let _: Created = try await harness.authenticated(.signedOut).get("/me")
            }
            #expect(error?.kind == .unauthorized)
            #expect(error?.code == "SESSION_REQUIRED")
        }

        #expect(harness.server.requests.isEmpty)
        #expect(events == [.sessionExpired])
    }

    @Test func `a refresh that fails offline keeps the network error and the session`() async {
        let harness = Harness(Self.rejectingOldToken)
        let session = FakeCredentials(token: BearerToken(value: "old", expiresAt: nil)) { _ in
            throw AppError(kind: .network, code: AppError.Code.network)
        }

        let events = await harness.collectEvents {
            let error = await #expect(throws: AppError.self) {
                let _: Created = try await harness.authenticated(session.credentials).get("/me")
            }
            #expect(error?.kind == .network)
        }

        #expect(events.isEmpty)
        #expect(session.token.value?.value == "old")
    }

    @Test func `renewals that keep failing offline are limited without ending the session`() async {
        let harness = Harness { _ in .json(200, #"{"id":"me"}"#) }
        let session = FakeCredentials(token: BearerToken(value: "old", expiresAt: Harness.now.addingTimeInterval(3600))) { _ in
            throw AppError(kind: .network, code: AppError.Code.network)
        }
        let client = harness.authenticated(session.credentials)

        var codes: [String] = []
        let events = await harness.collectEvents {
            for _ in 0 ..< 6 {
                do {
                    let _: Created = try await client.get("/me")
                } catch {
                    let error = AppError(error)
                    #expect(error.kind == .network)
                    codes.append(error.code)
                }
            }
        }

        #expect(codes == Array(repeating: AppError.Code.network, count: 5) + ["SESSION_REFRESH_LIMITED"])
        #expect(session.refreshCount.value == 5)
        #expect(harness.server.requests.isEmpty)
        #expect(events.isEmpty)
    }

    @Test func `signing in after a signed-out request takes effect at once`() async throws {
        let harness = Harness { _ in .json(200, #"{"id":"me"}"#) }
        let session = FakeCredentials(token: nil) { _ in "unused" }
        let client = harness.authenticated(session.credentials)

        await #expect(throws: AppError.self) {
            let _: Created = try await client.get("/me")
        }
        session.token.setValue(BearerToken(value: "signed-in", expiresAt: nil))
        let me: Created = try await client.get("/me")

        #expect(me == Created(id: "me"))
        #expect(harness.server.requests.map { $0.header("Authorization") } == ["Bearer signed-in"])
    }
}
