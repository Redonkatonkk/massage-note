import Foundation

// Optional booleans mirror optional contract fields: nil means "not sent", which is not `false`.
// swiftlint:disable discouraged_optional_boolean

// Responses of the sign-in routes in apps/cloudflare/src/auth-routes.mts; `AppSessionResponse` is in
// packages/contracts/src/user.ts. `DELETE /auth/session(s)` answer `{ authenticated: false }`, which the App ignores.

/// `POST /auth/account-status`: whether a phone number has an account, and whether it can sign in with a password.
public struct AccountStatus: Decodable, Sendable, Hashable {
    public var exists: Bool
    public var hasPassword: Bool

    public init(exists: Bool, hasPassword: Bool) {
        self.exists = exists
        self.hasPassword = hasPassword
    }
}

/// `POST /auth/password`: a Firebase custom token to exchange for an ID token.
public struct CustomTokenResponse: Decodable, Sendable, Hashable {
    public var customToken: String

    public init(customToken: String) {
        self.customToken = customToken
    }
}

/// `POST /auth/app-session` and `POST /auth/app-dev-session`: the bearer session the App sends as `Authorization`.
public struct AppSessionResponse: Decodable, Sendable, Hashable {
    public var authenticated: Bool
    public var uid: String?
    public var developmentOnly: Bool?
    public var sessionToken: String
    public var expiresAt: Date

    public init(authenticated: Bool, uid: String? = nil, developmentOnly: Bool? = nil, sessionToken: String, expiresAt: Date) {
        self.authenticated = authenticated
        self.uid = uid
        self.developmentOnly = developmentOnly
        self.sessionToken = sessionToken
        self.expiresAt = expiresAt
    }
}

// swiftlint:enable discouraged_optional_boolean
