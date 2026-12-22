import Dependencies
import Foundation
@testable import MNAuth
import MNCore
import MNModels
import MNNetworking

enum Sample {
    static let now = Date(timeIntervalSince1970: 1_800_000_000)
    static let session = StoredSession(token: "old-token", expiresAt: now.addingTimeInterval(3600), isDevelopment: false)
    static let developmentSession = StoredSession(token: "dev-token", expiresAt: now.addingTimeInterval(3600), isDevelopment: true)
    static let renewedJSON = #"{"authenticated":true,"uid":"u1","sessionToken":"new-token","expiresAt":"2027-01-15T00:00:00.000Z"}"#
    static let renewedExpiry = MNJSON.parseDate("2027-01-15T00:00:00Z") ?? now
}

/// Firebase with a scripted ID token; counts sign-outs. Every other method is unimplemented.
final class FirebaseSpy: Sendable {
    let idToken: LockIsolated<Result<String?, AppError>>
    let idTokenRequests = LockIsolated<[Bool]>([])
    let signOuts = LockIsolated(0)

    init(idToken: Result<String?, AppError> = .success("firebase-id-token")) {
        self.idToken = LockIsolated(idToken)
    }

    var client: FirebaseAuthClient {
        var client = FirebaseAuthClient.testValue
        client.currentIDToken = { forceRefresh in
            self.idTokenRequests.withValue { $0.append(forceRefresh) }
            return try self.idToken.value.get()
        }
        client.signOut = { self.signOuts.withValue { $0 += 1 } }
        return client
    }
}

/// The public API client, answering `POST /auth/app-session`.
final class AppSessionServer: Sendable {
    struct Request: Sendable, Equatable {
        let method: HTTPVerb
        let path: String
        let body: String?
        let idempotencyKey: IdempotencyKey?
    }

    let requests = LockIsolated<[Request]>([])
    private let reply: @Sendable () async throws -> String

    init(reply: @escaping @Sendable () async throws -> String = { Sample.renewedJSON }) {
        self.reply = reply
    }

    /// A server that refuses with `error`.
    convenience init(failing error: AppError) {
        self.init { throw error }
    }

    var client: APIClient {
        APIClient(
            get: unimplemented("publicAPIClient.get"),
            send: { method, path, _, body, key, _ in
                self.requests.withValue {
                    $0.append(Request(
                        method: method,
                        path: path,
                        body: body.flatMap { String(bytes: $0, encoding: .utf8) },
                        idempotencyKey: key,
                    ))
                }
                return try await APIResponse(body: Data(self.reply().utf8))
            },
            upload: unimplemented("publicAPIClient.upload"),
        )
    }
}

/// A session store over an in-memory keychain whose items the test can inspect.
struct Keychain {
    let items = LockIsolated<[String: Data]>([:])

    func store(holding session: StoredSession? = nil) async -> SessionStore {
        let store = SessionStore(keychain: .inMemory(items))
        if let session { await store.save(session) }
        return store
    }
}
