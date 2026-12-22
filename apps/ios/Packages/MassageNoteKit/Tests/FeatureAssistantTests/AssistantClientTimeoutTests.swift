import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import Testing

/// The live `AssistantClient` over a recording `\.apiClient`: the assistant's answers take longer than the general 30
/// seconds of a write, so its requests must say so themselves.
struct AssistantClientTimeoutTests {
    private nonisolated struct Request: Equatable, Sendable {
        var path: String
        /// Nil is the general timeout.
        var timeout: TimeInterval?
    }

    @Test func `a message waits 300 seconds and both transcriptions 60, other writes the general time`() async throws {
        let requests = LockIsolated<[Request]>([])
        let conversation = "/stores/s1/ai/conversations/c1"
        let transcription = Data(#"{"text":"加一笔","durationSeconds":3}"#.utf8)
        let turn = Data(#"{"id":"t1","text":"加一笔","outcome":"SUCCESS","createdAt":"2026-12-18T23:15:00.000Z"}"#.utf8)

        try await withDependencies {
            $0.apiClient.send = { _, path, _, _, _, timeout in
                requests.withValue { $0.append(Request(path: path, timeout: timeout)) }
                return APIResponse(body: turn)
            }
            $0.apiClient.upload = { path, _, _, timeout in
                requests.withValue { $0.append(Request(path: path, timeout: timeout)) }
                return APIResponse(body: transcription)
            }
        } operation: {
            let client = AssistantClient.liveValue
            let key = IdempotencyKey(rawValue: "form-key-0000000001")
            _ = try await client.send("s1", "c1", StoreAiTurnInput(text: "加一笔", locale: .zhCN, clientMessageId: "m1"), key)
            _ = try await client.transcribeSegment("s1", Data([1]))
            _ = try await client.transcribe("s1", Data([1]))
            try await client.confirmPreview("s1", "c1", "p1", StoreChatConfirmInput(confirmName: nil, locale: .zhCN), key)
        }

        #expect(requests.value == [
            Request(path: conversation + "/messages", timeout: 300),
            Request(path: "/stores/s1/ai/work/transcribe-segment", timeout: 60),
            Request(path: "/stores/s1/ai/work/transcribe", timeout: 60),
            Request(path: conversation + "/previews/p1/confirm", timeout: nil),
        ])
    }
}
