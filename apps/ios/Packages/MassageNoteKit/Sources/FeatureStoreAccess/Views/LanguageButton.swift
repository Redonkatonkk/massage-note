import MNDesignSystem
import MNStrings
import SwiftUI
import UIKit

/// The language entry at the top right of the no-store screen (tech spec 11.4): opens this app's page in the
/// Settings app, where iOS lists the app's languages. Switching there restarts the app in that language; the app
/// never switches its language itself. Same control as the sign-in pages (FeatureAuth's `LanguageButton`).
struct LanguageButton: View {
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
        } label: {
            Label(tr("语言"), systemImage: "globe")
                .labelStyle(.titleAndIcon)
        }
        .tint(MNColor.text)
        .accessibilityHint(Text(tr("在系统设置中切换 App 语言")))
    }
}
