import Foundation
import MNCore

// Ported from storeAiTurnSchema and confirmStoreAiActionSchema (packages/contracts/src/ai.ts) and storeChatOpenInput,
// storeChatConfirmInput, storeChatLocale (apps/api/src/ai/store-chat-values.ts:16-18).

/// The language the assistant answers in. Also the `?locale` query of cancelling a preview.
public enum AssistantLocale: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case zhCN = "zh-CN"
    case enUS = "en-US"
    case unknown = "UNKNOWN"
}

/// `POST …/ai/conversations`: `startNew: false` reopens the newest conversation (creating one if there is none).
public struct StoreChatOpenInput: Encodable, Sendable, Equatable {
    public var startNew: Bool

    public init(startNew: Bool = false) {
        self.startNew = startNew
    }
}

/// `POST …/ai/conversations/:cid/messages`. `clientMessageId` is a UUID the App keeps for retries of the same message.
public struct StoreAiTurnInput: Encodable, Sendable, Equatable {
    public var text: String
    public var locale: AssistantLocale
    public var clientMessageId: String

    public init(text: String, locale: AssistantLocale, clientMessageId: String) {
        self.text = text
        self.locale = locale
        self.clientMessageId = clientMessageId
    }
}

/// `POST …/ai/conversations/:cid/previews/:pid/confirm`. `confirmName` is the text typed when the preview asks for it.
public struct StoreChatConfirmInput: Encodable, Sendable, Equatable {
    public let confirm = true
    public var confirmName: String?
    public var locale: AssistantLocale

    public init(confirmName: String? = nil, locale: AssistantLocale) {
        self.confirmName = confirmName
        self.locale = locale
    }
}
