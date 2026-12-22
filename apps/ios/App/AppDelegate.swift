import AppFeature
import UIKit

/// Forwards push tokens and notifications to Firebase through AppLifecycle (Firebase phone sign-in uses silent push).
/// The app target never imports Firebase directly (tech spec 7.4). `MassageNoteApp.init()` already called
/// `AppLifecycle.prepare()`, which started Firebase.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        AppLifecycle.didRegisterForRemoteNotifications(deviceToken: deviceToken)
    }

    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void,
    ) {
        // Firebase's phone verification push carries no data for the app; anything else is not used either.
        _ = AppLifecycle.didReceiveRemoteNotification(userInfo)
        completionHandler(.noData)
    }
}
