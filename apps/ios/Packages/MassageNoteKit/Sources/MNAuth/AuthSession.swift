import Dependencies

/// The session as FeatureAuth, AppFeature and FeatureProfile see it. The endpoints that create or end a session
/// (`POST /auth/app-session`, `DELETE /auth/session`, …) are in MNAPI's `AccountClient`; this only keeps the result.
public struct AuthSession: Sendable {
    /// The stored session, or nil when signed out. AppFeature reads it at launch.
    public var currentSession: @Sendable () async -> StoredSession?
    /// Keeps the session a sign-in returned (`StoredSession(response)`); requests use it at once.
    public var store: @Sendable (_ session: StoredSession) async -> Void
    /// Forgets the session on this device: clears the keychain and signs out of Firebase (tech spec 7.5). Call it
    /// after `DELETE /auth/session` or `/auth/sessions` (whether or not they succeeded), after deleting the
    /// account, and on `NetworkEvent.sessionExpired`.
    public var signOutLocally: @Sendable () async -> Void

    public init(
        currentSession: @escaping @Sendable () async -> StoredSession?,
        store: @escaping @Sendable (_ session: StoredSession) async -> Void,
        signOutLocally: @escaping @Sendable () async -> Void,
    ) {
        self.currentSession = currentSession
        self.store = store
        self.signOutLocally = signOutLocally
    }
}

extension AuthSession: DependencyKey {
    public static let liveValue: AuthSession = {
        @Dependency(\.sessionStore) var sessionStore
        @Dependency(\.firebaseAuth) var firebase
        return AuthSession(
            currentSession: { await sessionStore.load() },
            store: { await sessionStore.save($0) },
            signOutLocally: {
                await sessionStore.clear()
                firebase.signOut()
            },
        )
    }()

    public static let testValue = AuthSession(
        currentSession: unimplemented("AuthSession.currentSession", placeholder: nil),
        store: unimplemented("AuthSession.store"),
        signOutLocally: unimplemented("AuthSession.signOutLocally"),
    )
}

public extension DependencyValues {
    /// The stored session and local sign-out.
    var authSession: AuthSession {
        get { self[AuthSession.self] }
        set { self[AuthSession.self] = newValue }
    }
}
