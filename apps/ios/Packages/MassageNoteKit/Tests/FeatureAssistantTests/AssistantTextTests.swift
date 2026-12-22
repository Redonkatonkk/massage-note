@testable import FeatureAssistant
import Foundation
import MNDesignSystem
import MNStrings
import Testing
import UIKit

/// The composer's text rules (`composerMaxLength`, `appendVoiceText` in `store-ai-chat.tsx`) and what the answer
/// renderer drops before MarkdownUI sees it (`skipHtml` and the `img` component of `StoreAiReply`).
struct AssistantTextTests {

    // MARK: The header

    /// The title takes the free width, so the row offers `新对话` and `历史对话` only half of itself. What does not fit there
    /// breaks inside a word.
    @Test(arguments: [true, false])
    func `both header buttons fit on one line on the narrowest phone`(chinese: Bool) {
        let titles = { [tr("新对话"), tr("历史对话")] }
        let font = UIFont.systemFont(ofSize: 15, weight: .semibold) // `MNFont.bodyStrong` at the default text size
        let widths = (chinese ? inChinese(titles) : inEnglish(titles)).map { title in
            ceil((title as NSString).size(withAttributes: [.font: font]).width) + MNSpace.tight * 2
        }
        let offered = (375 - MNSpace.page * 2 - MNSpace.panel) / 2
        #expect(widths.reduce(MNSpace.tight, +) <= offered, "\(widths)")
    }

    // MARK: appendVoiceText (cases from store-ai-voice.test.tsx)

    @Test(arguments: [
        ("Details: ", "Cash sixty.", "Details: Cash sixty."),
        ("Details: Cash sixty.", "Card forty.", "Details: Cash sixty. Card forty."),
        ("刷卡", "四十美元。", "刷卡四十美元。"),
        ("", "Cash", "Cash"),
        ("Tip 20", "dollars", "Tip 20 dollars"),
        ("现金", "sixty", "现金sixty"),
        ("Cash", "六十", "Cash六十"),
        ("Cash,", "6", "Cash, 6"),
        ("Line\n", "next", "Line\nnext"),
    ])
    func `a transcript is appended with a space only between Latin words and numbers`(draft: String, transcript: String, expected: String) {
        #expect(AssistantDraft.appendingVoiceText(transcript, to: draft) == expected)
    }

    @Test func `the draft is cut at 4000 UTF-16 units without splitting a character`() {
        let long = String(repeating: "a", count: 3999) + "😀"
        #expect(AssistantDraft.length(long) == 4001)
        #expect(AssistantDraft.clamped(long) == String(repeating: "a", count: 3999))
        #expect(AssistantDraft.appendingVoiceText("bbb", to: String(repeating: "a", count: 3998)).count == 4000)
        #expect(AssistantDraft.clamped("短") == "短")
    }

    @Test func `only trimmed text of 1 to 4000 characters is sent`() {
        #expect(AssistantDraft.message(from: "  查询 \n") == "查询")
        #expect(AssistantDraft.message(from: " \n\t") == nil)
        #expect(AssistantDraft.message(from: String(repeating: "x", count: 4000)) != nil)
        #expect(AssistantDraft.message(from: String(repeating: "x", count: 4001)) == nil)
    }

    // MARK: Markdown

    @Test func `raw HTML is dropped and images become their alt text`() {
        let answer = [
            "- 查看[计算口径](/help)",
            "- ![图表说明](https://example.com/report.png)",
            "- <b>原始 HTML</b>",
            "<!-- 注释 -->数据仅包括服务费。<br/>",
        ].joined(separator: "\n")

        #expect(MarkdownSanitizer.sanitize(answer) == [
            "- 查看[计算口径](/help)",
            "- 图表说明",
            "- 原始 HTML",
            "数据仅包括服务费。",
        ].joined(separator: "\n"))
    }

    @Test func `code, autolinks, comparisons and tables are left as written`() {
        let answer = [
            "Use `<b>` and ``a `<i>` b`` here; see <https://example.com>.",
            "1 < 2 and 3 > 2",
            "```html",
            "<div>![x](y)</div>",
            "```",
            "| 指标 | 结果 |",
            "|---|---:|",
            "| 日均客流 | **14.03 人次 / 天** |",
        ].joined(separator: "\n")

        #expect(MarkdownSanitizer.sanitize(answer) == answer)
    }

    @Test func `an unclosed backtick does not protect the rest of the line`() {
        #expect(MarkdownSanitizer.sanitize("a ` <b>b</b>") == "a ` b")
    }
}
