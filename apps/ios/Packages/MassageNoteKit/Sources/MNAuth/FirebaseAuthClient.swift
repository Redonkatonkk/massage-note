import Dependencies
import FirebaseAuth
import FirebaseCore
import Foundation
import MNCore

// The only file that imports Firebase (tech spec 7.4). Everything else, the app target included, goes through
// `FirebaseAuthClient`.

/// Firebase phone sign-in and the Firebase session used to renew the app session (tech spec 7.4, 7.5).
/// Failures are thrown as `AppError` (`FirebaseAuthErrors`).
public struct FirebaseAuthClient: Sendable {
    /// Starts Firebase once, and only when `GoogleService-Info.plist` is in the app bundle. Call at launch.
    public var configure: @Sendable () -> Void
    /// Sends the SMS code to `phoneE164` (`+1…`) with SMS text in `languageCode` (`zh-CN`, `en-US`); returns the
    /// verification ID. Without silent push (the simulator) Firebase shows a reCAPTCHA page first.
    public var sendCode: @Sendable (_ phoneE164: String, _ languageCode: String) async throws -> String
    /// Signs in to Firebase with the verification ID and the 6-digit code; returns an ID token.
    public var signInWithCode: @Sendable (_ verificationID: String, _ code: String) async throws -> String
    /// Signs in to Firebase with the custom token from `POST /auth/password`; returns an ID token.
    public var signInWithCustomToken: @Sendable (_ token: String) async throws -> String
    /// The current user's ID token, renewed first when `forceRefresh`; nil when nobody is signed in to Firebase.
    public var currentIDToken: @Sendable (_ forceRefresh: Bool) async throws -> String?
    /// Signs out of Firebase on this device.
    public var signOut: @Sendable () -> Void
    /// Hands Firebase the reCAPTCHA page's return URL; true when it was Firebase's.
    public var handleOpenURL: @Sendable (URL) -> Bool
    /// Hands Firebase the APNs device token for silent-push phone verification.
    public var setAPNSToken: @Sendable (Data) -> Void
    /// Hands Firebase a remote notification; true when it was Firebase's phone verification push.
    public var handleRemoteNotification: @Sendable ([AnyHashable: Any]) -> Bool

    public init(
        configure: @escaping @Sendable () -> Void,
        sendCode: @escaping @Sendable (_ phoneE164: String, _ languageCode: String) async throws -> String,
        signInWithCode: @escaping @Sendable (_ verificationID: String, _ code: String) async throws -> String,
        signInWithCustomToken: @escaping @Sendable (_ token: String) async throws -> String,
        currentIDToken: @escaping @Sendable (_ forceRefresh: Bool) async throws -> String?,
        signOut: @escaping @Sendable () -> Void,
        handleOpenURL: @escaping @Sendable (URL) -> Bool,
        setAPNSToken: @escaping @Sendable (Data) -> Void,
        handleRemoteNotification: @escaping @Sendable ([AnyHashable: Any]) -> Bool,
    ) {
        self.configure = configure
        self.sendCode = sendCode
        self.signInWithCode = signInWithCode
        self.signInWithCustomToken = signInWithCustomToken
        self.currentIDToken = currentIDToken
        self.signOut = signOut
        self.handleOpenURL = handleOpenURL
        self.setAPNSToken = setAPNSToken
        self.handleRemoteNotification = handleRemoteNotification
    }
}

extension FirebaseAuthClient: DependencyKey {
    /// `Auth.auth()` and `PhoneAuthProvider`. Before `configure` (or without the plist) the calls fail with
    /// `FIREBASE_NOT_CONFIGURED`, `currentIDToken` returns nil and the rest do nothing.
    public static let liveValue = FirebaseAuthClient(
        configure: {
            guard FirebaseApp.app() == nil,
                  Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil
            else { return }
            FirebaseApp.configure()
        },
        sendCode: { phoneE164, languageCode in
            try await firebase {
                Auth.auth().languageCode = languageCode
                return try await PhoneAuthProvider.provider().verifyPhoneNumber(phoneE164, uiDelegate: nil)
            }
        },
        signInWithCode: { verificationID, code in
            try await firebase {
                let credential = PhoneAuthProvider.provider().credential(
                    withVerificationID: verificationID,
                    verificationCode: code,
                )
                return try await Auth.auth().signIn(with: credential).user.getIDToken()
            }
        },
        signInWithCustomToken: { token in
            try await firebase {
                try await Auth.auth().signIn(withCustomToken: token).user.getIDToken()
            }
        },
        currentIDToken: { forceRefresh in
            guard isConfigured, let user = Auth.auth().currentUser else { return nil }
            return try await firebase { try await user.getIDToken(forcingRefresh: forceRefresh) }
        },
        signOut: {
            guard isConfigured else { return }
            do {
                try Auth.auth().signOut()
            } catch {
                Log.auth.error("Firebase sign-out failed: \(mapped(error).code, privacy: .public)")
            }
        },
        handleOpenURL: { url in isConfigured && Auth.auth().canHandle(url) },
        setAPNSToken: { token in
            guard isConfigured else { return }
            Auth.auth().setAPNSToken(token, type: .unknown)
        },
        handleRemoteNotification: { userInfo in isConfigured && Auth.auth().canHandleNotification(userInfo) },
    )

    public static let testValue = FirebaseAuthClient(
        configure: unimplemented("FirebaseAuthClient.configure"),
        sendCode: unimplemented("FirebaseAuthClient.sendCode"),
        signInWithCode: unimplemented("FirebaseAuthClient.signInWithCode"),
        signInWithCustomToken: unimplemented("FirebaseAuthClient.signInWithCustomToken"),
        currentIDToken: unimplemented("FirebaseAuthClient.currentIDToken"),
        signOut: unimplemented("FirebaseAuthClient.signOut"),
        handleOpenURL: unimplemented("FirebaseAuthClient.handleOpenURL", placeholder: false),
        setAPNSToken: unimplemented("FirebaseAuthClient.setAPNSToken"),
        handleRemoteNotification: unimplemented("FirebaseAuthClient.handleRemoteNotification", placeholder: false),
    )

    private static var isConfigured: Bool { FirebaseApp.app() != nil }

    /// Runs a Firebase call, failing early when Firebase is not configured and mapping its errors.
    private static func firebase<T>(_ operation: () async throws -> T) async throws -> T {
        guard isConfigured else { throw FirebaseAuthErrors.notConfigured }
        do {
            return try await operation()
        } catch {
            throw mapped(error)
        }
    }

    /// Firebase Auth errors by their name; anything else through `AppError(_:)` (URL errors, cancellation).
    private static func mapped(_ error: any Error) -> AppError {
        let nsError = error as NSError
        guard nsError.domain == AuthErrors.domain else { return AppError(error) }
        return FirebaseAuthErrors.appError(name: nsError.userInfo[AuthErrors.userInfoNameKey] as? String)
    }
}

public extension DependencyValues {
    /// Firebase Auth. Only MNAuth's session refresh, FeatureAuth and AppFeature's launch hooks use it.
    var firebaseAuth: FirebaseAuthClient {
        get { self[FirebaseAuthClient.self] }
        set { self[FirebaseAuthClient.self] = newValue }
    }
}
