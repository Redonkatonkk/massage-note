import FeatureAuth
import FeatureProfile
import FeatureStoreAccess
import Foundation
import MNDesignSystem
import SwiftUI

/// The screen of each `AppPhase`.
struct AppPhaseView: View {
    let model: AppModel

    var body: some View {
        switch model.phase {
        case .launching:
            // The launch screen's color (Info.plist `UILaunchScreen` = `LaunchBackground`), so launch has no flash.
            MNColor.ground.ignoresSafeArea()
        case .signedOut:
            AuthFlowView()
        case .loadingAccount:
            AccountLoadingView()
        case let .needsProfile(me):
            CompleteProfileView(me: me)
        case let .noStore(me):
            // Without a store there is no 我的 tab, so the join screen links to account deletion itself
            // (App Store guideline 5.1.1(v), tech spec 9.13).
            JoinStoreView(
                defaultDisplayName: me.firstName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
                isRoot: true,
            ) {
                DeleteAccountView()
            }
        case let .ready(context):
            // A new context (store switch, changed role) rebuilds every page of the tab bar (tech spec 4.7).
            StoreRootView(context: context) { await model.retryStoreOpening() }
                .id(ObjectIdentifier(context))
        case .upgradeRequired:
            UpgradeRequiredView(appStoreURL: AppStoreLink.url)
        case let .failed(error):
            AccountFailedView(
                error: error,
                retry: { await model.retryAccount() },
                signOut: { await model.signOutFailedAccount() },
            )
        }
    }
}
