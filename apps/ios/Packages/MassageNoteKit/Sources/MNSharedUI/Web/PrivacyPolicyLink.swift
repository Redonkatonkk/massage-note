import MNDesignSystem
import MNStrings
import SwiftUI

/// `隐私政策` as a small text button that opens the web's `/privacy` in Safari. It belongs on every page a person may
/// see before they have a store (App Store guideline 5.1.1: the policy is easy to reach wherever data is asked for);
/// 我的 lists the same page among its rows.
public struct PrivacyPolicyLink: View {
    private let site: URL
    @State private var isOpen = false

    /// - Parameter site: `APIEnvironment.siteURL`.
    public init(site: URL) {
        self.site = site
    }

    /// The policy on the site root.
    public static func url(site: URL) -> URL {
        site.appending(path: "privacy")
    }

    public var body: some View {
        TextButton(tr("隐私政策")) { isOpen = true }
            // The label starts where the text above it does; the button's own side padding is only its touch area.
            .padding(.leading, -MNSpace.tight)
            .fullScreenCover(isPresented: $isOpen) {
                SafariView(url: Self.url(site: site)) { isOpen = false }
                    .ignoresSafeArea()
            }
    }
}
