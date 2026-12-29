import MNDesignSystem
import MNStrings
import SwiftUI

/// What the assistant sends to which company and what for: the text a member agrees to (`AssistantConsent` in
/// MNSession). The 助手 tab shows it when it asks, 我的 when it offers to take the consent back. It must agree with the
/// web's privacy policy (`apps/web/app/privacy/page.tsx`): change both together, and raise `AssistantConsent.version` when
/// it tells a member something new.
public struct AssistantDisclosure: View {
    struct Item: Identifiable {
        var title: String
        var text: String
        var id: String { title }
    }

    public init() {}

    static var introduction: String {
        tr("AI 助手用其他公司的 AI 服务回答问题和识别语音。你同意后，App 才会把下面的内容经我们的服务器发给它们。")
    }

    static var items: [Item] {
        [
            Item(
                title: tr("你的问题和店里的记录"),
                text: tr("你输入的问题，以及回答所需的店里记录（例如员工姓名、手机号、记工和收入），发给 OpenAI，用来生成回答。"),
            ),
            Item(
                title: tr("语音输入的录音"),
                text: tr("只在你使用语音输入时，录音发给 OpenAI 或 MiniMax，用来转成文字。Massage Note 不保存录音。"),
            ),
            Item(
                title: tr("发送的图片"),
                text: tr("你随消息发送的图片会交给 OpenAI 识别。Massage Note 不保存原图。"),
            ),
        ]
    }

    static var companies: String {
        tr("这些公司按各自的隐私政策处理收到的内容。")
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            Text(Self.introduction)
                .font(MNFont.body)
                .foregroundStyle(MNColor.text)
            Panel(separated: true) {
                ForEach(Self.items) { item in
                    VStack(alignment: .leading, spacing: MNSpace.tight) {
                        Text(item.title)
                            .font(MNFont.bodyStrong)
                        Text(item.text)
                            .font(MNFont.body)
                    }
                    .foregroundStyle(MNColor.text)
                    .padding(MNSpace.panel)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                }
            }
            Text(Self.companies)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}
