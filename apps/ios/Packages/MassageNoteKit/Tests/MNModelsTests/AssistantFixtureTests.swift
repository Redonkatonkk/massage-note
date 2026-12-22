import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// The store assistant's conversation, history and transcription responses.
struct AssistantFixtureTests {
    @Test func conversations() throws {
        let list = try Fixture.decode([AssistantConversation].self, "assistant-conversations")
        #expect(list.map { String($0.id.suffix(1)) } == ["2", "1"])
        #expect(list[0].lastMessageAt == MNJSON.parseDate("2026-12-18T21:12:30.500Z"))
        #expect(list[1].createdAt == MNJSON.parseDate("2026-12-10T15:00:00Z"))
        #expect(try Fixture.decode(AssistantConversationRef.self, "assistant-conversation-ref").id == list[0].id)
    }

    @Test func `history with A pending preview`() throws {
        let history = try Fixture.decode(AssistantHistory.self, "assistant-history")
        #expect(history.nextBefore == history.turns.first?.id)
        #expect(history.turns.map(\.outcome) == [.success, .preview, .confirmed, .success, .interrupted])
        let preview = try #require(history.turns[1].preview)
        #expect(preview.status == .pending)
        #expect(preview.operation == "UPDATE_SERVICE_ITEM")
        #expect(preview.payload?.params["serviceName"] == "足疗")
        #expect(preview.payload?.data["priceCents"] == .number(5500))
        #expect(preview.payload?.data["tags"] == .array([.string("foot")]))
        #expect(preview.payload?.priceOptions == ["60 分钟 $55"])
        #expect(preview.payload?.confirmName == nil)
        #expect(preview.expiresAt == MNJSON.parseDate("2026-12-18T21:20:00.000Z"))
    }

    @Test func `history with an older work record preview`() throws {
        let turn = try Fixture.decode(AssistantHistory.self, "assistant-history").turns[2]
        #expect(turn.clientMessageId == nil)
        #expect(turn.preview?.status == .consumed)
        #expect(turn.preview?.payload == nil)
        #expect(turn.preview?.target?["employeeName"]?.stringValue == "Mei Lin")
        #expect(turn.preview?.before == nil)
        #expect(turn.preview?.warnings == [])
        #expect(turn.result?["operation"]?.stringValue == "CREATE_WORK_RECORD")
    }

    @Test func `workflow and error`() throws {
        let turns = try Fixture.decode(AssistantHistory.self, "assistant-history").turns
        #expect(turns[3].workflow == .storeImport)
        #expect(turns[3].answer == nil)
        #expect(turns[4].error == "AI_TIMEOUT")
        #expect(turns[4].preview == nil)
    }

    @Test func transcription() throws {
        let result = try Fixture.decode(TranscriptionResponse.self, "assistant-transcription")
        #expect(result.text == "给 Anna 记一笔 Combo 九十分钟")
        #expect(result.durationSeconds == 4.82)
    }
}
