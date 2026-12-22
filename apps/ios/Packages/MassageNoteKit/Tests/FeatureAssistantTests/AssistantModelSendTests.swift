import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import Testing

/// `AssistantModel.send()` (tech spec 9.12 发送, 7.6): the request body, the recovery of a failed send through the
/// history by `clientMessageId` (`store-ai-chat.tsx` `send`), keys of retries, `PROCESSING` and the `.full`
/// announcement of a turn that changed data.
struct AssistantModelSendTests {
    let server = FakeAssistantServer()

    private func loadedModel(turns: [AssistantTurn] = [AssistantTest.turn(1)]) async -> AssistantModel {
        server.opening(turns: turns)
        let model = AssistantTest.model { server.install(into: &$0) }
        await model.load()
        return model
    }

    @Test(arguments: [true, false])
    func `a message is sent trimmed, in the App language, with a new clientMessageId, and its turn is shown`(chinese: Bool) async {
        let model = await loadedModel()
        let firstID = UUID(1).uuidString.lowercased() // UUID(0) was the key of `open`
        server.send(.success(AssistantTest.turn(2, text: "查询今天的记工", clientMessageID: firstID)))
        model.draft = "  查询今天的记工 \n"

        if chinese { await inChineseAsync { await model.send() } } else { await inEnglishAsync { await model.send() } }

        let sent = server.sends.value
        #expect(sent.count == 1)
        #expect(sent.first?.conversationID == AssistantTest.conversationID)
        #expect(sent.first?.input == StoreAiTurnInput(text: "查询今天的记工", locale: chinese ? .zhCN : .enUS, clientMessageId: firstID))
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-1", "turn-2"])
        #expect(model.draft.isEmpty)
        #expect(model.pendingText == nil)
        #expect(model.activity == nil)
        #expect(model.unsentMessage == nil)
    }

    @Test func `a turn that carried out an action makes the other tabs read again`() async {
        let model = await loadedModel()
        server.send(
            .success(AssistantTest.turn(2, text: "删除记工", answer: "已删除", result: .object(["operation": .string("work_remove")]))),
            .success(AssistantTest.turn(3, text: "查询", answer: "好的")),
        )

        let changes = await AssistantTest.changes(of: model) {
            model.draft = "删除记工"
            await model.send()
            model.draft = "查询"
            await model.send()
        }

        #expect(changes == [.full])
    }

    @Test func `a failed send reads the history and finds the turn by clientMessageId`() async {
        let model = await loadedModel()
        let clientID = UUID(1).uuidString.lowercased() // UUID(0) was the key of `open`
        server.send(.failure(AssistantTest.networkError))
        server.history(
            AssistantTest.conversationID,
            .success(AssistantHistory(turns: [AssistantTest.turn(1), AssistantTest.turn(2, text: "查询", clientMessageID: clientID)])),
        )
        model.draft = "查询"

        await model.send()

        #expect(server.historyReads.value.count == 2)
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-1", "turn-2"])
        #expect(model.draft.isEmpty)
        #expect(model.unsentMessage == nil)
        #expect(!model.offersSendRetry)
        #expect(model.toasts.current == nil)
    }

    @Test func `a send whose result is unknown goes back into the composer and its retry sends the same clientMessageId and key`() async {
        let model = await loadedModel()
        server.send(.failure(AssistantTest.networkError), .success(AssistantTest.turn(2, text: "查询")))
        model.draft = "查询"

        await model.send()
        #expect(model.draft == "查询")
        #expect(model.offersSendRetry)
        #expect(model.toasts.current == nil)

        await model.send()
        let sent = server.sends.value
        #expect(sent.count == 2)
        #expect(sent[0].input.clientMessageId == sent[1].input.clientMessageId)
        #expect(sent[0].key == sent[1].key)
        #expect(model.unsentMessage == nil)
        #expect(!model.offersSendRetry)
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-1", "turn-2"])
    }

    @Test func `a refused send shows why, keeps the clientMessageId and takes a new key`() async {
        let model = await loadedModel()
        server.send(.failure(AssistantTest.refusal), .success(AssistantTest.turn(2, text: "查询")))
        model.draft = "查询"

        await inChineseAsync { await model.send() }
        #expect(model.draft == "查询")
        #expect(!model.offersSendRetry)
        #expect(model.toasts.current?.message == "消息不能为空")

        await model.send()
        let sent = server.sends.value
        #expect(sent[0].input.clientMessageId == sent[1].input.clientMessageId)
        #expect(sent[0].key != sent[1].key)
    }

    @Test func `an edited message after a failure is a new message`() async {
        let model = await loadedModel()
        server.send(.failure(AssistantTest.networkError), .success(AssistantTest.turn(2, text: "查询本周")))
        model.draft = "查询"
        await model.send()

        model.draft = "查询本周"
        #expect(!model.offersSendRetry)
        await model.send()

        let sent = server.sends.value
        #expect(sent[0].input.clientMessageId != sent[1].input.clientMessageId)
        #expect(sent[0].key != sent[1].key)
    }

    @Test func `while a turn is processing nothing is sent until the refresh shows its answer`() async {
        let model = await loadedModel(turns: [AssistantTest.turn(1, answer: nil, outcome: .processing)])
        server.history(
            AssistantTest.conversationID,
            .success(AssistantHistory(turns: [AssistantTest.turn(1, answer: nil, outcome: .processing)])),
            .success(AssistantHistory(turns: [AssistantTest.turn(1, answer: "完成", outcome: .success)])),
        )
        model.draft = "下一句"

        #expect(model.isProcessing)
        #expect(!model.canSend)
        await model.send()
        #expect(server.sends.value.isEmpty)

        await model.refresh()
        #expect(model.isProcessing)
        await model.refresh()
        #expect(!model.isProcessing)
        #expect(model.canSend)
        #expect(model.conversation.value?.turns.first?.answer == "完成")
    }

    @Test func `an empty or whitespace draft is not sent`() async {
        let model = await loadedModel()
        model.draft = " \n "

        #expect(!model.canSend)
        await model.send()
        #expect(server.sends.value.isEmpty)
    }
}
