import Dependencies
import MNNetworking

extension SessionCredentials {
    /// The keychain session (`\.sessionStore`) and its renewal through Firebase and `\.publicAPIClient`
    /// (tech spec 7.5). AppFeature installs it once at launch, before anything sends a request:
    ///
    ///     prepareDependencies { $0.sessionCredentials = .live }
    ///
    /// Each access builds a new renewal coordinator, so read it once.
    public static var live: SessionCredentials {
        @Dependency(\.sessionStore) var store
        @Dependency(\.firebaseAuth) var firebase
        @Dependency(\.publicAPIClient) var api
        return SessionCredentials(store: store, firebase: firebase, api: api)
    }

    /// Credentials over explicit parts (`live` and tests).
    init(store: SessionStore, firebase: FirebaseAuthClient, api: APIClient) {
        let refresher = SessionRefresher(store: store, firebase: firebase, api: api)
        self.init(
            current: { await store.load()?.bearerToken },
            refresh: { try await refresher.refresh() },
        )
    }
}
