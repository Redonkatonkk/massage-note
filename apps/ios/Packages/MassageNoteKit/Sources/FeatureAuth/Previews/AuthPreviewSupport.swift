import Dependencies
import Foundation
import MNAPI
import MNAuth
import MNCore
import MNModels

/// Offline stand-ins for `#Preview` blocks: every sign-in call answers at once with made-up values, so a preview
/// can be tapped through without the network, Firebase or the keychain. Never used by the app.
enum AuthPreview {
    /// Made-up number in the 555-01xx range.
    static let phoneText = "(202) 555-0123"

    static func dependencies(_ values: inout DependencyValues) {
        var environment = APIEnvironment.live
        environment.devAuthEnabled = true
        values.apiEnvironment = environment
        let session = AppSessionResponse(authenticated: true, sessionToken: "preview", expiresAt: Date(timeIntervalSinceNow: 86400))
        values.accountClient.accountStatus = { _ in AccountStatus(exists: true, hasPassword: true) }
        values.accountClient.passwordLogin = { _ in CustomTokenResponse(customToken: "preview") }
        values.accountClient.createAppSession = { _ in session }
        values.accountClient.createDevSession = { _ in session }
        values.accountClient.updateProfile = { input, _ in ProfileName(firstName: input.firstName, lastName: input.lastName) }
        values.firebaseAuth.sendCode = { _, _ in "preview" }
        values.firebaseAuth.signInWithCode = { _, _ in "preview" }
        values.firebaseAuth.signInWithCustomToken = { _ in "preview" }
        values.firebaseAuth.currentIDToken = { _ in "preview" }
        values.authSession = AuthSession(currentSession: { nil }, store: { _ in }, signOutLocally: {})
        values.date = .constant(Date())
    }

    /// The sign-in flow on `path` with the preview dependencies.
    static func model(_ path: [AuthStep] = [], account: AccountStatus? = nil, codeSentAt: Date? = nil) -> AuthFlowModel {
        withDependencies(dependencies) {
            AuthFlowModel(previewPath: path, phoneText: phoneText, account: account, codeSentAt: codeSentAt)
        }
    }

    /// `/me` of an old account without a last name.
    static let me = MeResponse(
        id: "70000000-0000-4000-8000-000000000001",
        phoneE164: "+12025550123",
        firstName: "Mei",
        status: "ACTIVE",
        needsProfile: true,
        hasPassword: true,
    )
}
