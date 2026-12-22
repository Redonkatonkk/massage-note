import Dependencies
import Foundation
@testable import MNAuth
import MNCore
import MNModels
import MNNetworking
import Testing

/// `SessionCredentials.live`'s refresh, tech spec 7.5 steps 1–6.
struct SessionRefreshTests {
    let keychain = Keychain()

    func credentials(_ store: SessionStore, _ firebase: FirebaseSpy, _ server: AppSessionServer) -> SessionCredentials {
        SessionCredentials(store: store, firebase: firebase.client, api: server.client)
    }

    @Test func `a renewal sends the fresh ID token, stores the new session and returns its token`() async throws {
        let store = await keychain.store(holding: Sample.session)
        let firebase = FirebaseSpy()
        let server = AppSessionServer()

        let token = try await credentials(store, firebase, server).refresh()

        #expect(token == "new-token")
        #expect(firebase.idTokenRequests.value == [true])
        #expect(server.requests.value == [
            .init(method: .post, path: "/auth/app-session", body: #"{"idToken":"firebase-id-token"}"#, idempotencyKey: nil),
        ])
        #expect(await store.load() == StoredSession(token: "new-token", expiresAt: Sample.renewedExpiry, isDevelopment: false))
        #expect(await SessionStore(keychain: .inMemory(keychain.items)).load()?.token == "new-token")
        #expect(firebase.signOuts.value == 0)
    }

    @Test func `a development session is never renewed`() async {
        let store = await keychain.store(holding: Sample.developmentSession)
        let server = AppSessionServer()

        let error = await #expect(throws: AppError.self) {
            try await credentials(store, FirebaseSpy(), server).refresh()
        }

        #expect(error?.kind == .unauthorized)
        #expect(error?.code == "SESSION_REQUIRED")
        #expect(server.requests.value.isEmpty)
        #expect(await store.load() == Sample.developmentSession)
    }

    @Test func `without a stored session there is nothing to renew`() async {
        let server = AppSessionServer()

        let error = await #expect(throws: AppError.self) {
            try await credentials(keychain.store(), FirebaseSpy(), server).refresh()
        }

        #expect(error?.kind == .unauthorized)
        #expect(server.requests.value.isEmpty)
    }

    @Test func `no Firebase user fails without asking the server`() async {
        let store = await keychain.store(holding: Sample.session)
        let firebase = FirebaseSpy(idToken: .success(nil))
        let server = AppSessionServer()

        let error = await #expect(throws: AppError.self) {
            try await credentials(store, firebase, server).refresh()
        }

        #expect(error?.kind == .unauthorized)
        #expect(server.requests.value.isEmpty)
        #expect(await store.load() == Sample.session)
    }

    static let refusals: [AppError] = [
        AppError(kind: .unauthorized, code: "INVALID_FIREBASE_TOKEN", message: "验证码登录已失效，请重新登录", requestID: "r1"),
        AppError(kind: .forbidden, code: "ACCOUNT_DISABLED", message: "此账号已停用，请联系系统管理员", requestID: "r2"),
        AppError(kind: .validation, code: "REGISTRATION_REQUIRED", message: "首次注册需要填写姓名并设置密码", requestID: "r3"),
        AppError(kind: .conflict, code: "PHONE_ACCOUNT_CONFLICT", message: "此手机号码已关联其他账号，请联系系统管理员", requestID: "r4"),
        AppError(kind: .unknown, code: "HTTP_404", message: "没有找到请求的内容", requestID: "r5"),
    ]

    @Test(arguments: refusals)
    func `a 4xx refusal clears the session, signs out of Firebase and ends as unauthorized`(_ refusal: AppError) async {
        let store = await keychain.store(holding: Sample.session)
        let firebase = FirebaseSpy()

        let error = await #expect(throws: AppError.self) {
            try await credentials(store, firebase, AppSessionServer(failing: refusal)).refresh()
        }

        #expect(error == AppError(kind: .unauthorized, code: refusal.code, message: refusal.message, requestID: refusal.requestID))
        #expect(await store.load() == nil)
        #expect(keychain.items.value.isEmpty)
        #expect(firebase.signOuts.value == 1)
    }

    static let transientFailures: [AppError] = [
        AppError(kind: .network, code: AppError.Code.network),
        AppError(kind: .network, code: AppError.Code.timeout),
        AppError(kind: .server, code: "AUTH_UNAVAILABLE"),
        AppError(kind: .server, code: AppError.Code.requestFailed),
        AppError(kind: .servicePaused(resumesAt: Sample.now), code: "DATABASE_QUOTA_EXHAUSTED"),
        AppError(kind: .rateLimited, code: "RATE_LIMITED"),
        AppError(kind: .upgradeRequired, code: "CLIENT_UPGRADE_REQUIRED"),
    ]

    @Test(arguments: transientFailures)
    func `a failure without a verdict is rethrown and the session is kept`(_ failure: AppError) async {
        let store = await keychain.store(holding: Sample.session)
        let firebase = FirebaseSpy()

        let error = await #expect(throws: AppError.self) {
            try await credentials(store, firebase, AppSessionServer(failing: failure)).refresh()
        }

        #expect(error == failure)
        #expect(await store.load() == Sample.session)
        #expect(firebase.signOuts.value == 0)
    }

    @Test func `a Firebase sign-in that is gone ends the session`() async {
        let store = await keychain.store(holding: Sample.session)
        let firebase = FirebaseSpy(idToken: .failure(AppError(kind: .unauthorized, code: "FIREBASE_USER_TOKEN_EXPIRED")))
        let server = AppSessionServer()

        let error = await #expect(throws: AppError.self) {
            try await credentials(store, firebase, server).refresh()
        }

        #expect(error?.kind == .unauthorized)
        #expect(error?.code == "FIREBASE_USER_TOKEN_EXPIRED")
        #expect(server.requests.value.isEmpty)
        #expect(await store.load() == nil)
        #expect(firebase.signOuts.value == 1)
    }

    @Test func `an offline Firebase keeps the session`() async {
        let store = await keychain.store(holding: Sample.session)
        let firebase = FirebaseSpy(idToken: .failure(AppError(kind: .network, code: "FIREBASE_NETWORK_REQUEST_FAILED")))

        let error = await #expect(throws: AppError.self) {
            try await credentials(store, firebase, AppSessionServer()).refresh()
        }

        #expect(error?.kind == .network)
        #expect(await store.load() == Sample.session)
        #expect(firebase.signOuts.value == 0)
    }

    @Test func `concurrent refreshes share one renewal`() async throws {
        let store = await keychain.store(holding: Sample.session)
        let server = AppSessionServer {
            try await Task.sleep(for: .milliseconds(100))
            return Sample.renewedJSON
        }
        let credentials = credentials(store, FirebaseSpy(), server)

        async let first = credentials.refresh()
        async let second = credentials.refresh()
        let tokens = try await [first, second]

        #expect(tokens == ["new-token", "new-token"])
        #expect(server.requests.value.count == 1)
    }

    @Test func `the current token carries the expiry, except for a development session`() async {
        let session = await credentials(keychain.store(holding: Sample.session), FirebaseSpy(), AppSessionServer())
        let development = await credentials(Keychain().store(holding: Sample.developmentSession), FirebaseSpy(), AppSessionServer())
        let signedOut = await credentials(Keychain().store(), FirebaseSpy(), AppSessionServer())

        #expect(await session.current() == BearerToken(value: "old-token", expiresAt: Sample.session.expiresAt))
        #expect(await session.currentToken() == "old-token")
        #expect(await development.current() == BearerToken(value: "dev-token", expiresAt: nil))
        #expect(await signedOut.current() == nil)
    }
}
