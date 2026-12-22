import Dependencies
import Foundation
import MNCore
import MNModels
import MNNetworking

/// The store assistant: conversations, turns, previews and voice (tech spec 7.7 `AssistantClient`, 9.12). The two
/// transcription uploads send raw audio without an idempotency key.
public struct AssistantClient: Sendable {
    /// `GET /stores/:storeId/ai/conversations`.
    public var conversations: @Sendable (_ storeID: String) async throws -> [AssistantConversation]
    /// `POST /stores/:storeId/ai/conversations` with `{ startNew }`.
    public var open: @Sendable (_ storeID: String, _ input: StoreChatOpenInput, _ key: IdempotencyKey) async throws
        -> AssistantConversationRef
    /// `POST /stores/:storeId/ai/conversations/:cid/select` with `{}`.
    public var select: @Sendable (_ storeID: String, _ conversationID: String, _ key: IdempotencyKey) async throws
        -> AssistantConversationRef
    /// `GET /stores/:storeId/ai/conversations/:cid?before`: 40 turns, before the turn id `before` when given.
    public var history: @Sendable (_ storeID: String, _ conversationID: String, _ before: String?) async throws -> AssistantHistory
    /// `POST /stores/:storeId/ai/conversations/:cid/messages` with `{ text, locale, clientMessageId }`.
    public var send: @Sendable (_ storeID: String, _ conversationID: String, _ input: StoreAiTurnInput, _ key: IdempotencyKey) async throws
        -> AssistantTurn
    /// `POST /stores/:storeId/ai/conversations/:cid/previews/:pid/confirm`. Read the history again afterwards.
    public var confirmPreview: @Sendable (
        _ storeID: String,
        _ conversationID: String,
        _ previewID: String,
        _ input: StoreChatConfirmInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
    /// `DELETE /stores/:storeId/ai/conversations/:cid/previews/:pid?locale`: the server words the cancellation turn in
    /// `locale`. Read the history again afterwards.
    public var cancelPreview: @Sendable (
        _ storeID: String,
        _ conversationID: String,
        _ previewID: String,
        _ locale: AssistantLocale,
        _ key: IdempotencyKey,
    ) async throws -> Void
    /// `POST /stores/:storeId/ai/work/transcribe-segment`: a WAV recording of at most 6 seconds (`audio/wav`).
    public var transcribeSegment: @Sendable (_ storeID: String, _ wav: Data) async throws -> TranscriptionResponse
    /// `POST /stores/:storeId/ai/work/transcribe`: an AAC recording of 6 to 60 seconds (`audio/mp4`).
    public var transcribe: @Sendable (_ storeID: String, _ m4a: Data) async throws -> TranscriptionResponse
}

extension AssistantClient: DependencyKey {
    /// `send` answers only when the whole turn is finished: several model calls, each up to 45 seconds on the server,
    /// with nothing sent meanwhile. Giving up earlier would lose the answer and leave the conversation locked.
    static let turnTimeout: TimeInterval = 300
    /// A recording of up to 60 seconds is uploaded, transcribed and only then answered.
    static let transcriptionTimeout: TimeInterval = 60

    public static let liveValue: AssistantClient = {
        @Dependency(\.apiClient) var api
        return AssistantClient(
            conversations: { storeID in
                try await api.get("/stores/\(storeID)/ai/conversations")
            },
            open: { storeID, input, key in
                try await api.send(.post, "/stores/\(storeID)/ai/conversations", body: input, idempotencyKey: key)
            },
            select: { storeID, conversationID, key in
                try await api.send(
                    .post,
                    "/stores/\(storeID)/ai/conversations/\(conversationID)/select",
                    body: EmptyInput(),
                    idempotencyKey: key,
                )
            },
            history: { storeID, conversationID, before in
                try await api.get(
                    "/stores/\(storeID)/ai/conversations/\(conversationID)",
                    query: before.map { [URLQueryItem(name: "before", value: $0)] } ?? [],
                )
            },
            send: { storeID, conversationID, input, key in
                try await api.send(
                    .post,
                    "/stores/\(storeID)/ai/conversations/\(conversationID)/messages",
                    body: input,
                    idempotencyKey: key,
                    timeout: turnTimeout,
                )
            },
            confirmPreview: { storeID, conversationID, previewID, input, key in
                try await api.send(
                    .post,
                    "/stores/\(storeID)/ai/conversations/\(conversationID)/previews/\(previewID)/confirm",
                    body: input,
                    idempotencyKey: key,
                )
            },
            cancelPreview: { storeID, conversationID, previewID, locale, key in
                try await api.send(
                    .delete,
                    "/stores/\(storeID)/ai/conversations/\(conversationID)/previews/\(previewID)",
                    query: [URLQueryItem(name: "locale", value: locale.rawValue)],
                    idempotencyKey: key,
                )
            },
            transcribeSegment: { storeID, wav in
                try await api.upload(
                    "/stores/\(storeID)/ai/work/transcribe-segment",
                    data: wav,
                    contentType: "audio/wav",
                    timeout: transcriptionTimeout,
                )
            },
            transcribe: { storeID, m4a in
                try await api.upload(
                    "/stores/\(storeID)/ai/work/transcribe",
                    data: m4a,
                    contentType: "audio/mp4",
                    timeout: transcriptionTimeout,
                )
            },
        )
    }()

    public static let testValue = AssistantClient(
        conversations: unimplemented("AssistantClient.conversations"),
        open: unimplemented("AssistantClient.open"),
        select: unimplemented("AssistantClient.select"),
        history: unimplemented("AssistantClient.history"),
        send: unimplemented("AssistantClient.send"),
        confirmPreview: unimplemented("AssistantClient.confirmPreview"),
        cancelPreview: unimplemented("AssistantClient.cancelPreview"),
        transcribeSegment: unimplemented("AssistantClient.transcribeSegment"),
        transcribe: unimplemented("AssistantClient.transcribe"),
    )
}

public extension DependencyValues {
    /// Assistant conversation, preview and transcription endpoints.
    var assistantClient: AssistantClient {
        get { self[AssistantClient.self] }
        set { self[AssistantClient.self] = newValue }
    }
}
