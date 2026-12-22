import MNCore

// Ported from packages/contracts/src/responses/stores.ts (MeResponse, MembershipSummary), packages/contracts/src/user.ts
// (AccountOwnedStores) and the Worker's /me routes (apps/cloudflare/src/user-routes.mts) for the small write responses.

/// One store the signed-in user belongs to.
public struct MembershipSummary: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var role: StoreRole
    public var displayName: String
    public var isServiceProvider: Bool
    public var store: StoreSummary

    public init(id: String, role: StoreRole, displayName: String, isServiceProvider: Bool, store: StoreSummary) {
        self.id = id
        self.role = role
        self.displayName = displayName
        self.isServiceProvider = isServiceProvider
        self.store = store
    }
}

/// `GET /me`: the account and its active memberships.
public struct MeResponse: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var phoneE164: String
    public var firstName: String?
    public var lastName: String?
    public var status: String
    public var needsProfile: Bool
    public var hasPassword: Bool
    public var memberships: [MembershipSummary]

    public init(
        id: String,
        phoneE164: String,
        firstName: String? = nil,
        lastName: String? = nil,
        status: String,
        needsProfile: Bool,
        hasPassword: Bool,
        memberships: [MembershipSummary] = [],
    ) {
        self.id = id
        self.phoneE164 = phoneE164
        self.firstName = firstName
        self.lastName = lastName
        self.status = status
        self.needsProfile = needsProfile
        self.hasPassword = hasPassword
        self.memberships = memberships
    }
}

/// `PATCH /me/profile`: the saved name (web `ProfileName` in apps/web/app/profile/profile-page-client.tsx).
public struct ProfileName: Decodable, Sendable, Hashable {
    public var firstName: String?
    public var lastName: String?

    public init(firstName: String? = nil, lastName: String? = nil) {
        self.firstName = firstName
        self.lastName = lastName
    }
}

/// `PATCH /me/password`: always `{ hasPassword: true }` on success.
public struct UpdatePasswordResponse: Decodable, Sendable, Hashable {
    public var hasPassword: Bool

    public init(hasPassword: Bool) {
        self.hasPassword = hasPassword
    }
}

/// `DELETE /me`: `{ deleted: true }` on success.
public struct DeleteAccountResponse: Decodable, Sendable, Hashable {
    public var deleted: Bool

    public init(deleted: Bool) {
        self.deleted = deleted
    }
}

/// `latestResource` of 409 `ACCOUNT_OWNS_STORE` from `DELETE /me`: the stores the user must delete first.
public struct AccountOwnedStores: Decodable, Sendable, Hashable {
    /// A store the account still owns; `version` is what `DeleteStoreInput` needs.
    public struct OwnedStore: Decodable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var version: Int

        public init(id: String, name: String, version: Int) {
            self.id = id
            self.name = name
            self.version = version
        }
    }

    public var stores: [OwnedStore]

    public init(stores: [OwnedStore] = []) {
        self.stores = stores
    }
}
