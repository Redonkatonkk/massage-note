import MNCore
import MNModels
import MNSession

/// Where the app is (tech spec 4.7). `AppRootView` shows one screen per phase; `AppModel` moves between them.
enum AppPhase {
    /// Reading the keychain at launch: a plain `MNColor.ground` screen, the same color as the launch screen.
    case launching
    /// No session: the sign-in flow (`FeatureAuth.AuthFlowView`).
    case signedOut
    /// `GET /me` after launch, after a sign-in or for a retry.
    case loadingAccount
    /// The account has no name yet (`FeatureAuth.CompleteProfileView`).
    case needsProfile(MeResponse)
    /// The account belongs to no store (`FeatureStoreAccess.JoinStoreView`, root form).
    case noStore(MeResponse)
    /// A store is open. The tab bar shows once `context.status` is loaded.
    case ready(StoreContext)
    /// The server refused this app version (426): only the update action is offered. Final until the app restarts.
    case upgradeRequired
    /// `GET /me` failed for another reason than a lost session: the reason and Retry.
    case failed(AppError)
}
