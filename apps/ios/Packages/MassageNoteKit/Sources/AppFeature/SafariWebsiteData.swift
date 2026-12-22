import Dependencies
import SafariServices

/// The cookies, storage and cache that `SFSafariViewController` keeps for this app, apart from Safari's. A web login
/// made there (FeatureProfile's `去网页转移店主` may ask for one) leaves the web's 14-day session cookie there, and that cookie
/// is not the App's session: `DELETE /auth/session` does not end it. So every sign-out clears it after the local one
/// (`AppModel.endSession`), and the next person on a shared phone cannot open the web as this account.
nonisolated struct SafariWebsiteData: Sendable {
    /// Clears everything it has stored (`SFSafariViewController.DataStore.default.clearWebsiteData()`).
    var clear: @Sendable () async -> Void
}

nonisolated extension SafariWebsiteData: DependencyKey {
    static let liveValue = SafariWebsiteData { await SFSafariViewController.DataStore.default.clearWebsiteData() }
    static let testValue = SafariWebsiteData(clear: unimplemented("SafariWebsiteData.clear"))
    static let previewValue = SafariWebsiteData {}
}

nonisolated extension DependencyValues {
    /// What Safari keeps for this app (`SafariWebsiteData`).
    var safariWebsiteData: SafariWebsiteData {
        get { self[SafariWebsiteData.self] }
        set { self[SafariWebsiteData.self] = newValue }
    }
}
