@testable import MNSharedUI
@testable import MNStrings
import Testing

/// The text a member agrees to before the assistant sends anything to another company (App Review Guideline 5.1.2(i)).
struct AssistantDisclosureTests {
    private func lines() -> [String] {
        [AssistantDisclosure.introduction] + AssistantDisclosure.items.flatMap { [$0.title, $0.text] } + [AssistantDisclosure.companies]
    }

    /// Version 1. When a change here tells a member something new, raise `AssistantConsent.version` with it, and change
    /// the web's privacy policy.
    @Test func `the text names what is sent, to whom and what for`() {
        #expect(MNStrings.$languageOverride.withValue(.chinese, operation: lines) == [
            "AI 助手用其他公司的 AI 服务回答问题和识别语音。你同意后，App 才会把下面的内容经我们的服务器发给它们。",
            "你的问题和店里的记录",
            "你输入的问题，以及回答所需的店里记录（例如员工姓名、手机号、记工和收入），发给 OpenAI，用来生成回答。",
            "语音输入的录音",
            "只在你使用语音输入时，录音发给 OpenAI 或 MiniMax，用来转成文字。Massage Note 不保存录音。",
            "这些公司按各自的隐私政策处理收到的内容。",
        ])
    }

    @Test func `the English says the same without Chinese left in it`() {
        let english = MNStrings.$languageOverride.withValue(.english, operation: lines)
        #expect(english.allSatisfy { !$0.contains(#/\p{Script=Han}/#) })
        #expect(english[2].contains("phone numbers"))
    }
}
