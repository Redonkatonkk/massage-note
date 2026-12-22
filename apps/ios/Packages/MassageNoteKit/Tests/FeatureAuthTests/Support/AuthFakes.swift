import Dependencies
@testable import FeatureAuth
import Foundation
import MNAPI
import MNAuth
import MNCore
import MNModels
import MNSharedUI

/// Made-up values for the sign-in tests (test tokens only, a 555-01xx number).
nonisolated enum Sample {
    static let now = Date(timeIntervalSince1970: 1_797_000_000)
    static let phoneText = "(202) 555-0123"
    static let phoneE164 = "+12025550123"
    static let session = AppSessionResponse(
        authenticated: true,
        uid: "firebase-uid",
        sessionToken: "session-token",
        expiresAt: now.addingTimeInterval(14 * 86400),
    )
    static let developmentSession = AppSessionResponse(
        authenticated: true,
        developmentOnly: true,
        sessionToken: "development-token",
        expiresAt: now.addingTimeInterval(14 * 86400),
    )
    static let networkError = AppError(kind: .network, code: AppError.Code.network)
}

/// What the flow asked of the server, Firebase, the keychain and AppFeature, and the failures to answer with.
/// Each scripted failure is used once, by the next call of that name.
final nonisolated class AuthSpy: Sendable {
    let status = LockIsolated(AccountStatus(exists: true, hasPassword: true))
    let currentIDToken = LockIsolated<String?>("fresh-id-token")
    let clock = LockIsolated(Sample.now)

    let accountStatusInputs = LockIsolated<[AccountStatusInput]>([])
    let passwordInputs = LockIsolated<[PasswordLoginInput]>([])
    let sessionInputs = LockIsolated<[AppSessionInput]>([])
    let developmentInputs = LockIsolated<[AppDevSessionInput]>([])
    let sentCodes = LockIsolated<[SentCode]>([])
    let verifiedCodes = LockIsolated<[VerifiedCode]>([])
    let customTokens = LockIsolated<[String]>([])
    let idTokenRequests = LockIsolated<[Bool]>([])
    let stored = LockIsolated<[StoredSession]>([])
    let reloads = LockIsolated(0)
    private let failures = LockIsolated<[Call: [AppError]]>([:])

    enum Call: Hashable, Sendable {
        case accountStatus, passwordLogin, createAppSession, createDevSession
        case sendCode, signInWithCode, signInWithCustomToken, currentIDToken
    }

    struct SentCode: Equatable, Sendable {
        var phoneE164: String
        var languageCode: String
    }

    struct VerifiedCode: Equatable, Sendable {
        var verificationID: String
        var code: String
    }

    /// The next `call` throws `error`.
    func fail(_ call: Call, with error: AppError) {
        failures.withValue { $0[call, default: []].append(error) }
    }

    fileprivate func check(_ call: Call) throws {
        let error = failures.withValue { failures -> AppError? in
            guard var queue = failures[call], !queue.isEmpty else { return nil }
            let first = queue.removeFirst()
            failures[call] = queue
            return first
        }
        if let error { throw error }
    }

    func advance(seconds: TimeInterval) {
        clock.withValue { $0 = $0.addingTimeInterval(seconds) }
    }

    /// Installs recording fakes for every client the flow uses.
    func install(_ values: inout DependencyValues, devAuthEnabled: Bool = false) {
        var environment = APIEnvironment.testValue
        environment.devAuthEnabled = devAuthEnabled
        values.apiEnvironment = environment
        values.date = DateGenerator { self.clock.value }
        values.accountClient.accountStatus = { input in
            self.accountStatusInputs.withValue { $0.append(input) }
            try self.check(.accountStatus)
            return self.status.value
        }
        values.accountClient.passwordLogin = { input in
            self.passwordInputs.withValue { $0.append(input) }
            try self.check(.passwordLogin)
            return CustomTokenResponse(customToken: "custom-token")
        }
        values.accountClient.createAppSession = { input in
            self.sessionInputs.withValue { $0.append(input) }
            try self.check(.createAppSession)
            return Sample.session
        }
        values.accountClient.createDevSession = { input in
            self.developmentInputs.withValue { $0.append(input) }
            try self.check(.createDevSession)
            return Sample.developmentSession
        }
        values.firebaseAuth.sendCode = { phone, language in
            let count = self.sentCodes.withValue { codes in
                codes.append(SentCode(phoneE164: phone, languageCode: language))
                return codes.count
            }
            try self.check(.sendCode)
            return "verification-\(count)"
        }
        values.firebaseAuth.signInWithCode = { verificationID, code in
            self.verifiedCodes.withValue { $0.append(VerifiedCode(verificationID: verificationID, code: code)) }
            try self.check(.signInWithCode)
            return "code-id-token"
        }
        values.firebaseAuth.signInWithCustomToken = { token in
            self.customTokens.withValue { $0.append(token) }
            try self.check(.signInWithCustomToken)
            return "custom-id-token"
        }
        values.firebaseAuth.currentIDToken = { forceRefresh in
            self.idTokenRequests.withValue { $0.append(forceRefresh) }
            try self.check(.currentIDToken)
            return self.currentIDToken.value
        }
        values.authSession = AuthSession(
            currentSession: { nil },
            store: { session in self.stored.withValue { $0.append(session) } },
            signOutLocally: {},
        )
    }

    /// AppFeature's actions, counting `reloadAccount` calls.
    @MainActor
    var appActions: AppActions {
        AppActions(
            reloadAccount: {
                self.reloads.withValue { $0 += 1 }
                return nil
            },
            switchStore: { _ in },
            signOut: { _ in },
        )
    }

    /// A sign-in flow wired to this spy.
    @MainActor
    func flow(devAuthEnabled: Bool = false) -> AuthFlowModel {
        let model = withDependencies {
            install(&$0, devAuthEnabled: devAuthEnabled)
        } operation: {
            AuthFlowModel()
        }
        model.appActions = appActions
        return model
    }
}
