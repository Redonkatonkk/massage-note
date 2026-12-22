import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// Asks before the first question or recording leaves for another company's AI (App Review Guideline 5.1.2(i)): what
/// is sent, to whom, what for, and where to take the consent back. `暂不使用` or a swipe sends nothing. A full-height
/// sheet, so the whole text is above the buttons.
struct AssistantConsentSheet: View {
    /// `APIEnvironment.siteURL`, for the privacy policy.
    let site: URL
    let agree: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    AssistantDisclosure()
                    Text(tr("你可以随时在「我的」里撤回同意。"))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                    PrivacyPolicyLink(site: site)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .navigationTitle(tr("使用 AI 助手前"))
            .navigationBarTitleDisplayMode(.inline)
            .bottomActionBar {
                TextButton(tr("暂不使用")) { dismiss() }
                // What was asked for goes on right after, which needs the network.
                PrimaryButton(tr("同意并继续"), action: agree)
                    .requiresNetwork()
            }
        }
        .offlineNotice()
    }
}

#if DEBUG
    #Preview("Consent") {
        AssistantConsentSheet(site: URL(filePath: "/")) {}
    }

    #Preview("Consent · large text") {
        AssistantConsentSheet(site: URL(filePath: "/")) {}
            .dynamicTypeSize(.accessibility2)
    }
#endif
