import Foundation
import MNCore
import MNModels
import MNNetworking

/// Renews the app session from the Firebase sign-in (tech spec 7.5 `refresh`, steps 1–6). Concurrent callers
/// (the API interceptor and the realtime socket) share one renewal.
actor SessionRefresher {
    static let path = "/auth/app-session"

    /// `POST /auth/app-session` with only the ID token: the account already exists.
    private struct Body: Encodable, Sendable {
        let idToken: String
    }

    private let store: SessionStore
    private let firebase: FirebaseAuthClient
    /// `\.publicAPIClient`: no `Authorization` and no interceptor, so a renewal never triggers another one.
    private let api: APIClient
    private var running: Task<String, any Error>?

    init(store: SessionStore, firebase: FirebaseAuthClient, api: APIClient) {
        self.store = store
        self.firebase = firebase
        self.api = api
    }

    /// The new session token. Throws `.unauthorized` when the session cannot be renewed (and has then been
    /// cleared if the server or Firebase refused it); rethrows anything else (offline, 5xx) with the session kept.
    func refresh() async throws -> String {
        if let running { return try await running.value }
        let task = Task { try await renew() }
        running = task
        defer { running = nil }
        return try await task.value
    }

    private func renew() async throws -> String {
        // 1. A development session cannot be renewed.
        guard let session = await store.load(), !session.isDevelopment else { throw AppError.sessionRequired }

        // 2. A fresh Firebase ID token. A Firebase sign-in that is gone ends the session.
        let idToken: String?
        do {
            idToken = try await firebase.currentIDToken(true)
        } catch {
            let error = AppError(error)
            throw error.kind == .unauthorized ? await endSession(error) : error
        }
        guard let idToken else { throw AppError.sessionRequired }

        // 3. Exchange it for a new app session.
        do {
            let response: AppSessionResponse = try await api.send(
                .post,
                Self.path,
                body: Body(idToken: idToken),
                idempotencyKey: nil,
            )
            // 4. Keep it.
            let renewed = StoredSession(response)
            await store.save(renewed)
            Log.auth.info("Session renewed")
            return renewed.token
        } catch {
            // 5. Offline, 5xx, paused, rate-limited: keep the session for a later try.
            // 6. A definitive 4xx: the session is over.
            let error = AppError(error)
            throw error.isClientRejection ? await endSession(error) : error
        }
    }

    /// Clears the keychain and the Firebase sign-in, and returns the refusal as `.unauthorized`.
    private func endSession(_ error: AppError) async -> AppError {
        await store.clear()
        firebase.signOut()
        Log.auth.notice("Session renewal refused (\(error.code, privacy: .public)); signed out")
        return AppError(kind: .unauthorized, code: error.code, message: error.message, requestID: error.requestID)
    }
}
