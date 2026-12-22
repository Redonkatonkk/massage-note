import Dependencies
import MNCore
import MNModels
import MNNetworking

/// Sign-in, the account and its sessions (tech spec 7.7 `AccountClient`). The four sign-in endpoints go through
/// `\.publicAPIClient` without `Authorization` or an idempotency key; everything else is signed in.
public struct AccountClient: Sendable {
    /// `POST /auth/account-status`: whether the number has an account and a password.
    public var accountStatus: @Sendable (_ input: AccountStatusInput) async throws -> AccountStatus
    /// `POST /auth/password`: a Firebase custom token for the phone and password.
    public var passwordLogin: @Sendable (_ input: PasswordLoginInput) async throws -> CustomTokenResponse
    /// `POST /auth/app-session`: exchanges a Firebase ID token for the App's bearer session.
    public var createAppSession: @Sendable (_ input: AppSessionInput) async throws -> AppSessionResponse
    /// `POST /auth/app-dev-session`: the local test login (development server only).
    public var createDevSession: @Sendable (_ input: AppDevSessionInput) async throws -> AppSessionResponse
    /// `DELETE /auth/session`: ends this device's session.
    public var signOut: @Sendable (_ key: IdempotencyKey) async throws -> Void
    /// `DELETE /auth/sessions`: ends every session of the account.
    public var revokeAll: @Sendable (_ key: IdempotencyKey) async throws -> Void
    /// `GET /me`: the account and its memberships.
    public var me: @Sendable () async throws -> MeResponse
    /// `PATCH /me/profile`: first and last name.
    public var updateProfile: @Sendable (_ input: UpdateProfileInput, _ key: IdempotencyKey) async throws -> ProfileName
    /// `PATCH /me/password`: sets or changes the password.
    public var updatePassword: @Sendable (_ input: UpdatePasswordInput, _ key: IdempotencyKey) async throws -> UpdatePasswordResponse
    /// `DELETE /me` with `{ confirmation: "DELETE" }`. 409 `ACCOUNT_OWNS_STORE` carries `AccountOwnedStores`.
    public var deleteAccount: @Sendable (_ key: IdempotencyKey) async throws -> DeleteAccountResponse
}

extension AccountClient: DependencyKey {
    public static let liveValue: AccountClient = {
        @Dependency(\.apiClient) var api
        @Dependency(\.publicAPIClient) var publicAPI
        return AccountClient(
            accountStatus: { input in
                try await publicAPI.send(.post, "/auth/account-status", body: input, idempotencyKey: nil)
            },
            passwordLogin: { input in
                try await publicAPI.send(.post, "/auth/password", body: input, idempotencyKey: nil)
            },
            createAppSession: { input in
                try await publicAPI.send(.post, "/auth/app-session", body: input, idempotencyKey: nil)
            },
            createDevSession: { input in
                try await publicAPI.send(.post, "/auth/app-dev-session", body: input, idempotencyKey: nil)
            },
            signOut: { key in
                try await api.send(.delete, "/auth/session", idempotencyKey: key)
            },
            revokeAll: { key in
                try await api.send(.delete, "/auth/sessions", idempotencyKey: key)
            },
            me: {
                try await api.get("/me")
            },
            updateProfile: { input, key in
                try await api.send(.patch, "/me/profile", body: input, idempotencyKey: key)
            },
            updatePassword: { input, key in
                try await api.send(.patch, "/me/password", body: input, idempotencyKey: key)
            },
            deleteAccount: { key in
                try await api.send(.delete, "/me", body: DeleteAccountInput(), idempotencyKey: key)
            },
        )
    }()

    public static let testValue = AccountClient(
        accountStatus: unimplemented("AccountClient.accountStatus"),
        passwordLogin: unimplemented("AccountClient.passwordLogin"),
        createAppSession: unimplemented("AccountClient.createAppSession"),
        createDevSession: unimplemented("AccountClient.createDevSession"),
        signOut: unimplemented("AccountClient.signOut"),
        revokeAll: unimplemented("AccountClient.revokeAll"),
        me: unimplemented("AccountClient.me"),
        updateProfile: unimplemented("AccountClient.updateProfile"),
        updatePassword: unimplemented("AccountClient.updatePassword"),
        deleteAccount: unimplemented("AccountClient.deleteAccount"),
    )
}

public extension DependencyValues {
    /// Sign-in, account and session endpoints.
    var accountClient: AccountClient {
        get { self[AccountClient.self] }
        set { self[AccountClient.self] = newValue }
    }
}
