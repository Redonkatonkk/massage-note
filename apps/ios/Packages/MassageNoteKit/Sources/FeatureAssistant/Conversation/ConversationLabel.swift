import Foundation
import MNCore
import MNModels
import MNStrings

/// A row of the history sheet: when the conversation last had a message, on the store's clock, and which older
/// assistant it came from (the web's `<option>` text in `store-ai-chat.tsx`).
nonisolated struct ConversationLabel: Equatable, Sendable {
    /// `12月18日 周五 6:15 PM` / `Fri, Dec 18 6:15 PM`.
    var title: String
    /// `记工历史` or `财务历史` for conversations of the older work and finance assistants; nil for store ones.
    var kind: String?

    init(_ conversation: AssistantConversation, timeZone: TimeZone) {
        let local = StoreTime.local(conversation.lastMessageAt, in: timeZone)
        title = DateDisplay.day(local.date, chinese: MNStrings.isChinese) + " " + local.time.display
        kind = Self.kind(conversation.assistantType)
    }

    /// `STORE` has no label, `WORK_RECORD` is the work history, anything else the finance history (as the web).
    static func kind(_ assistantType: String) -> String? {
        switch assistantType {
        case "STORE": nil
        case "WORK_RECORD": tr("记工历史")
        default: tr("财务历史")
        }
    }
}
