import Dependencies
import Foundation
import MNAuth
import MNNetworking

/// The app target's hooks into the package (tech spec 7.4, 7.5). The app target never imports Firebase; it calls
/// these from `MassageNoteApp` and `AppDelegate`, and `AppRootView` forwards `.onOpenURL` itself.
public enum AppLifecycle {
    private static var isPrepared = false

    /// Installs the live session credentials (`SessionCredentials.live` from MNAuth) with `prepareDependencies` and
    /// starts Firebase. Call it first thing in `MassageNoteApp.init()`, before any view or dependency is created;
    /// later calls do nothing.
    public static func prepare() {
        guard !isPrepared else { return }
        isPrepared = true
        prepareDependencies { $0.sessionCredentials = .live }
        @Dependency(\.firebaseAuth) var firebaseAuth
        firebaseAuth.configure()
    }

    /// `application(_:didRegisterForRemoteNotificationsWithDeviceToken:)`: Firebase phone sign-in uses silent push.
    public static func didRegisterForRemoteNotifications(deviceToken: Data) {
        @Dependency(\.firebaseAuth) var firebaseAuth
        firebaseAuth.setAPNSToken(deviceToken)
    }

    /// `application(_:didReceiveRemoteNotification:fetchCompletionHandler:)`. True when Firebase consumed the
    /// notification (phone verification).
    public static func didReceiveRemoteNotification(_ userInfo: [AnyHashable: Any]) -> Bool {
        @Dependency(\.firebaseAuth) var firebaseAuth
        return firebaseAuth.handleRemoteNotification(userInfo)
    }

    /// `.onOpenURL`: the reCAPTCHA page's return URL during phone sign-in. True when Firebase handled it.
    @discardableResult
    public static func handleOpenURL(_ url: URL) -> Bool {
        @Dependency(\.firebaseAuth) var firebaseAuth
        return firebaseAuth.handleOpenURL(url)
    }
}
