import Foundation

// Request bodies of the sign-in routes. They have no Zod schema; the Worker reads them in
// apps/cloudflare/src/auth-routes.mts and identity-d1.mts (`registrationInput`, `initialPasswordInput`).

/// `POST /auth/account-status`: whether the number has an account and a password.
public struct AccountStatusInput: Encodable, Sendable, Equatable {
    /// `+1` and ten digits.
    public var phoneE164: String

    public init(phoneE164: String) {
        self.phoneE164 = phoneE164
    }
}

/// `POST /auth/password`: password sign-in; returns a Firebase custom token.
public struct PasswordLoginInput: Encodable, Sendable, Equatable {
    public var phoneE164: String
    public var password: String

    public init(phoneE164: String, password: String) {
        self.phoneE164 = phoneE164
        self.password = password
    }
}

/// `POST /auth/app-session` (tech spec 5.1): exchanges a Firebase ID token for the App's bearer session.
/// `registration` is required for a new number, `passwordSetup` for an old account without a password.
public struct AppSessionInput: Encodable, Sendable, Equatable {
    /// First sign-in of a new number: the name and password to create the account with.
    public struct Registration: Encodable, Sendable, Equatable {
        public var firstName: String
        public var lastName: String
        public var password: String

        public init(firstName: String, lastName: String, password: String) {
            self.firstName = firstName
            self.lastName = lastName
            self.password = password
        }
    }

    /// The first password of an existing account that signed in by code only.
    public struct PasswordSetup: Encodable, Sendable, Equatable {
        public var password: String

        public init(password: String) {
            self.password = password
        }
    }

    public var idToken: String
    public var registration: Registration?
    public var passwordSetup: PasswordSetup?

    public init(idToken: String, registration: Registration? = nil, passwordSetup: PasswordSetup? = nil) {
        self.idToken = idToken
        self.registration = registration
        self.passwordSetup = passwordSetup
    }
}

/// `POST /auth/app-dev-session`: the local test login (NestJS development server only; the Worker returns 404).
public struct AppDevSessionInput: Encodable, Sendable, Equatable {
    public var phoneE164: String

    public init(phoneE164: String) {
        self.phoneE164 = phoneE164
    }
}
