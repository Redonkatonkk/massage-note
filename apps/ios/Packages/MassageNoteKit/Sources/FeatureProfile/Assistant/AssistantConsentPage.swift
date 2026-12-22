import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// `AI 助手数据共享`: whether this member lets the assistant send questions, store records and recordings to other
/// companies, what that covers, and `撤回同意`. It does not offer to agree: the 助手 tab asks when there is something to
/// send.
struct AssistantConsentPage: View {
    let model: ProfileModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                Panel {
                    ListRow(tr("状态"), value: model.assistantConsentText, isMuted: !model.hasAssistantConsent)
                }
                AssistantDisclosure()
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    if model.hasAssistantConsent {
                        Panel {
                            Button(tr("撤回同意"), role: .destructive) { model.withdrawAssistantConsent() }
                                .buttonStyle(.mnText)
                                .padding(.horizontal, MNSpace.item)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    Text(footnote)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .padding(.horizontal, MNSpace.panel)
                }
            }
            .padding(MNSpace.page)
        }
        .background(MNColor.ground)
        .navigationTitle(tr("AI 助手数据共享"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { model.readAssistantConsent() }
    }

    private var footnote: String {
        model.hasAssistantConsent
            ? tr("撤回后，下次提问或使用语音输入前会重新询问你。已经发出的内容无法收回。")
            : tr("下次提问或使用语音输入前会先询问你。以前的对话仍可查看。")
    }
}

#if DEBUG
    #Preview("AI data sharing · on") {
        ProfilePreview.assistantConsent(isGiven: true)
    }

    #Preview("AI data sharing · off") {
        ProfilePreview.assistantConsent(isGiven: false)
    }
#endif
