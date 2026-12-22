import Foundation

/// The app's App Store page for the upgrade gate: Info.plist `MNAppStoreURL` (`https://apps.apple.com/…` or
/// `itms-apps://…`). Nil while the key is missing or empty (before the app is listed); the gate then explains
/// where to update instead of offering a button.
enum AppStoreLink {
    static var url: URL? {
        url(from: Bundle.main.object(forInfoDictionaryKey: "MNAppStoreURL") as? String)
    }

    /// Accepts only an App Store link, so a typo or an unexpanded build setting never becomes a button.
    static func url(from text: String?) -> URL? {
        guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty,
              let url = URL(string: text), let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "itms-apps",
              let host = url.host()?.lowercased(),
              host == "apps.apple.com" || host == "itunes.apple.com"
        else { return nil }
        return url
    }
}
