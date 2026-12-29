import Foundation
import MNCore

// Ported from storeChatTranscript in apps/api/src/ai/store-chat-values.ts:97-111, publicStoreActionPreview in
// apps/api/src/ai/store-action-values.ts:162-169, the conversation list and transcription responses of the Worker
// (apps/cloudflare/src/ai-chat.mts, ai-work-speech.mts) and the web's `Turn`/`Preview` types (apps/web/app/store-ai-chat.tsx).

/// How a turn ended. `PROCESSING` older than the server's timeout is reported as `INTERRUPTED`.
public enum AssistantTurnOutcome: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case processing = "PROCESSING"
    case success = "SUCCESS"
    case preview = "PREVIEW"
    case error = "ERROR"
    case confirmed = "CONFIRMED"
    case cancelled = "CANCELLED"
    case interrupted = "INTERRUPTED"
    case unknown = "UNKNOWN"
}

/// Where a confirmable preview stands. Only `PENDING` can be confirmed or cancelled.
public enum AssistantPreviewStatus: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case pending = "PENDING"
    case confirmed = "CONFIRMED"
    case expired = "EXPIRED"
    case cancelled = "CANCELLED"
    case consumed = "CONSUMED"
    case unknown = "UNKNOWN"
}

/// A web-only flow a turn opened; the App shows it as a link to the web.
public enum AssistantWorkflow: String, Codable, Sendable, Hashable, UnknownCaseDecodable {
    case storeImport = "store_import"
    case unknown = "UNKNOWN"
}

/// One entry of `GET /stores/:storeId/ai/conversations`, newest first.
public struct AssistantConversation: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var assistantType: String
    public var createdAt: Date
    public var lastMessageAt: Date

    public init(id: String, assistantType: String = "STORE", createdAt: Date, lastMessageAt: Date) {
        self.id = id
        self.assistantType = assistantType
        self.createdAt = createdAt
        self.lastMessageAt = lastMessageAt
    }
}

/// `POST …/ai/conversations` and `POST …/ai/conversations/:cid/select`: the conversation to show.
public struct AssistantConversationRef: Decodable, Sendable, Hashable, Identifiable {
    public var id: String

    public init(id: String) {
        self.id = id
    }
}

/// An action the assistant prepared and waits to have confirmed. Store actions carry `payload`; the older work-record
/// previews (web `AiPreview`) carry `target`, `before`, `after` and `warnings` instead.
public struct AssistantPreview: Decodable, Sendable, Hashable, Identifiable {
    /// What a store action will do: string parameters, the data to write and the confirmation text.
    public struct Payload: Decodable, Sendable, Hashable {
        public var params: [String: String]
        public var data: [String: JSONValue]
        public var priceOptions: [String]?
        /// The name the user must type before confirming (deleting a member or item), when required.
        public var confirmName: String?
        public var targetName: String?

        public init(
            params: [String: String] = [:],
            data: [String: JSONValue] = [:],
            priceOptions: [String]? = nil,
            confirmName: String? = nil,
            targetName: String? = nil,
        ) {
            self.params = params
            self.data = data
            self.priceOptions = priceOptions
            self.confirmName = confirmName
            self.targetName = targetName
        }
    }

    public var previewId: String
    public var operation: String
    public var status: AssistantPreviewStatus
    public var expiresAt: Date
    public var payload: Payload?
    public var target: JSONValue?
    public var before: JSONValue?
    public var after: JSONValue?
    public var warnings: [String]?

    public var id: String { previewId }

    public init(
        previewId: String,
        operation: String,
        status: AssistantPreviewStatus,
        expiresAt: Date,
        payload: Payload? = nil,
        target: JSONValue? = nil,
        before: JSONValue? = nil,
        after: JSONValue? = nil,
        warnings: [String]? = nil,
    ) {
        self.previewId = previewId
        self.operation = operation
        self.status = status
        self.expiresAt = expiresAt
        self.payload = payload
        self.target = target
        self.before = before
        self.after = after
        self.warnings = warnings
    }
}

/// One exchange: the user's text and the assistant's answer. `POST …/messages` returns one; history returns a page.
/// A turn from another permission scope comes back with empty `text` and no answer.
public struct AssistantTurn: Decodable, Sendable, Hashable, Identifiable {
    public var id: String
    public var clientMessageId: String?
    public var text: String
    /// Markdown.
    public var answer: String?
    public var outcome: AssistantTurnOutcome
    public var createdAt: Date
    public var preview: AssistantPreview?
    public var photoPreviews: [AssistantPreview]?
    public var hasImage: Bool?
    public var workflow: AssistantWorkflow?
    public var error: String?
    /// What a confirmed action returned (opaque; the web reads only `operation`).
    public var result: JSONValue?

    public init(
        id: String,
        clientMessageId: String? = nil,
        text: String,
        answer: String? = nil,
        outcome: AssistantTurnOutcome,
        createdAt: Date,
        preview: AssistantPreview? = nil,
        photoPreviews: [AssistantPreview]? = nil,
        hasImage: Bool? = nil,
        workflow: AssistantWorkflow? = nil,
        error: String? = nil,
        result: JSONValue? = nil,
    ) {
        self.id = id
        self.clientMessageId = clientMessageId
        self.text = text
        self.answer = answer
        self.outcome = outcome
        self.createdAt = createdAt
        self.preview = preview
        self.photoPreviews = photoPreviews
        self.hasImage = hasImage
        self.workflow = workflow
        self.error = error
        self.result = result
    }
}

/// `GET …/ai/conversations/:cid?before`: a page of turns, oldest first; `nextBefore` reads the page before it.
public struct AssistantHistory: Decodable, Sendable, Hashable {
    public var turns: [AssistantTurn]
    public var nextBefore: String?

    public init(turns: [AssistantTurn] = [], nextBefore: String? = nil) {
        self.turns = turns
        self.nextBefore = nextBefore
    }
}

/// `POST …/ai/work/transcribe` and `…/transcribe-segment`: the recognized text and the recording's length.
public struct TranscriptionResponse: Decodable, Sendable, Hashable {
    public var text: String
    public var durationSeconds: Double

    public init(text: String, durationSeconds: Double) {
        self.text = text
        self.durationSeconds = durationSeconds
    }
}
