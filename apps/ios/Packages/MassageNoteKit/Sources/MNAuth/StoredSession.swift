import Foundation
import MNModels
import MNNetworking

/// The app session kept in the keychain (tech spec 3.1, 7.4): the bearer token, when the server stops accepting it,
/// and whether it came from the local test login (`POST /auth/app-dev-session`), which cannot be renewed.
public struct StoredSession: Codable, Sendable, Equatable {
    public var token: String
    public var expiresAt: Date
    public var isDevelopment: Bool

    public init(token: String, expiresAt: Date, isDevelopment: Bool) {
        self.token = token
        self.expiresAt = expiresAt
        self.isDevelopment = isDevelopment
    }

    /// The session `POST /auth/app-session` or `POST /auth/app-dev-session` returned.
    public init(_ response: AppSessionResponse) {
        self.init(
            token: response.sessionToken,
            expiresAt: response.expiresAt,
            isDevelopment: response.developmentOnly == true,
        )
    }

    /// What the API client's interceptor sees. A development session carries no expiry there: it cannot be
    /// renewed, so it is used until the server rejects it instead of failing a renewal 48 hours early.
    var bearerToken: BearerToken {
        BearerToken(value: token, expiresAt: isDevelopment ? nil : expiresAt)
    }
}
