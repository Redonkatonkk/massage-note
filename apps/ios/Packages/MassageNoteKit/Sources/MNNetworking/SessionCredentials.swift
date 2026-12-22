import Dependencies
import Foundation

/// A session token and when it expires, as the request interceptor sees it.
public struct BearerToken: Sendable, Equatable {
    public var value: String
    /// When the server stops accepting the token. `nil` means "never renew early; wait for a 401"
    /// (development sessions, or a provider that does not know the expiry).
    public var expiresAt: Date?

    public init(value: String, expiresAt: Date?) {
        self.value = value
        self.expiresAt = expiresAt
    }
}

/// Access to the current app session token, for anything that authenticates a request
/// (the APIClient interceptor, the realtime WebSocket). MNAuth owns the keychain and provides
/// `SessionCredentials.live`; AppFeature installs it at launch with `prepareDependencies`.
/// MNNetworking cannot depend on MNAuth, hence this seam.
public struct SessionCredentials: Sendable {
    /// The stored session token, or nil when signed out.
    public var currentToken: @Sendable () async -> String?
    /// The stored token together with its expiry. The API client renews the session before a request
    /// when `expiresAt` is less than 48 hours away (tech spec 7.5). Set by both initializers.
    public var current: @Sendable () async -> BearerToken?
    /// Called after a 401: get a new session from Firebase (tech spec 7.5) and return its token.
    /// Throws `.network` without clearing the session when offline; throws `.unauthorized`
    /// after clearing the session when the server refuses.
    public var refresh: @Sendable () async throws -> String

    /// A provider that only knows the token; the API client then renews only after a 401.
    public init(
        currentToken: @escaping @Sendable () async -> String?,
        refresh: @escaping @Sendable () async throws -> String,
    ) {
        self.currentToken = currentToken
        current = { await currentToken().map { BearerToken(value: $0, expiresAt: nil) } }
        self.refresh = refresh
    }

    /// A provider that knows the expiry too, so the API client can renew ahead of time.
    public init(
        current: @escaping @Sendable () async -> BearerToken?,
        refresh: @escaping @Sendable () async throws -> String,
    ) {
        self.current = current
        currentToken = { await current()?.value }
        self.refresh = refresh
    }

    /// No session: every request goes out unauthenticated.
    public static let signedOut = SessionCredentials(
        currentToken: { nil },
        refresh: { throw AppErrorFactory.unauthorized() },
    )
}

extension SessionCredentials: DependencyKey {
    /// Replaced at launch by MNAuth's live value (see AppFeature).
    public static let liveValue = SessionCredentials.signedOut
    public static let testValue = SessionCredentials.signedOut
}

public extension DependencyValues {
    var sessionCredentials: SessionCredentials {
        get { self[SessionCredentials.self] }
        set { self[SessionCredentials.self] = newValue }
    }
}
