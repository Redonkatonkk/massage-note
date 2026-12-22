import Foundation

// Ported from packages/contracts/src/user.ts (updateProfileSchema, updatePasswordSchema, deleteAccountSchema) and
// packages/contracts/src/store.ts (createJoinRequestSchema, deleteStoreSchema).

/// `PATCH /me/profile`: both names, trimmed, 1–50 characters.
public struct UpdateProfileInput: Encodable, Sendable, Equatable {
    public var firstName: String
    public var lastName: String

    public init(firstName: String, lastName: String) {
        self.firstName = firstName
        self.lastName = lastName
    }
}

/// `PATCH /me/password`: send `currentPassword` only when the account already has a password.
public struct UpdatePasswordInput: Encodable, Sendable, Equatable {
    public var currentPassword: String?
    public var newPassword: String

    public init(currentPassword: String? = nil, newPassword: String) {
        self.currentPassword = currentPassword
        self.newPassword = newPassword
    }
}

/// `DELETE /me` (tech spec 5.3): always `{ "confirmation": "DELETE" }`.
public struct DeleteAccountInput: Encodable, Sendable, Equatable {
    public let confirmation = "DELETE"

    public init() {}
}

/// `POST /stores/:storeId/join-requests`: the name to show in the store.
public struct CreateJoinRequestInput: Encodable, Sendable, Equatable {
    public var displayName: String

    public init(displayName: String) {
        self.displayName = displayName
    }
}

/// `DELETE /stores/:storeId`: used only when an owner deletes the account (tech spec 7.7).
public struct DeleteStoreInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var reason: String

    public init(version: Int, reason: String) {
        self.version = version
        self.reason = reason
    }
}
