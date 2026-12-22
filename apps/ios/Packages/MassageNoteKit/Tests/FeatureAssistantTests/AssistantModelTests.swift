import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNTestSupport
import Testing

/// `AssistantModel` reading and switching conversations (tech spec 9.12 对话): open, history, earlier pages,
/// the history sheet, new and other conversations.
struct AssistantModelTests {
    let server = FakeAssistantServer()

    private func model(membership: MembershipSummary = AssistantTest.ownerMembership) -> AssistantModel {
        AssistantTest.model(membership: membership) { server.install(into: &$0) }
    }

    // MARK: Opening

    @Test func `opening the tab opens the newest conversation without starting a new one, then reads its history`() async {
        server.opening(turns: [AssistantTest.turn(1), AssistantTest.turn(2)], nextBefore: "turn-1")
        let model = model()

        await model.start()
        await model.start()

        #expect(server.opens.value.map(\.startNew) == [false])
        #expect(server.historyReads.value == [.init(conversationID: AssistantTest.conversationID, before: nil)])
        #expect(model.conversation.value?.id == AssistantTest.conversationID)
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-1", "turn-2"])
        #expect(model.conversation.value?.nextBefore == "turn-1")
        #expect(!model.isLocked)
        #expect(model.scrollToEndRequests == 1)
    }

    @Test func `the history fixture decodes into the conversation as the server sends it`() async throws {
        let history = try Fixture.decode(AssistantHistory.self, "assistant-history")
        server.open(.success(AssistantConversationRef(id: AssistantTest.conversationID)))
        server.history(AssistantTest.conversationID, .success(history))
        let model = model()

        await model.load()

        #expect(model.conversation.value?.turns.count == 5)
        #expect(model.conversation.value?.nextBefore == history.nextBefore)
        #expect(model.preview("6d000000-0000-4000-8000-000000000001")?.status == .pending)
        #expect(!model.isProcessing)
    }

    @Test func `a failed history read keeps the opened conversation, so the retry only reads the history`() async {
        server.open(.success(AssistantConversationRef(id: AssistantTest.conversationID)))
        server.history(
            AssistantTest.conversationID,
            .failure(AssistantTest.networkError),
            .success(AssistantHistory(turns: [AssistantTest.turn(1)])),
        )
        let model = model()

        await model.load()
        #expect(model.conversation.error?.code == AppError.Code.network)
        #expect(model.canSwitchConversation)

        await model.load()
        #expect(server.opens.value.count == 1)
        #expect(server.historyReads.value.count == 2)
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-1"])
    }

    @Test func `an open whose result is unknown is sent again with the same key`() async {
        server.open(.failure(AssistantTest.networkError), .success(AssistantConversationRef(id: AssistantTest.conversationID)))
        server.history(AssistantTest.conversationID, .success(AssistantHistory()))
        let model = model()

        await model.load()
        await model.load()

        let keys = server.opens.value.map(\.key)
        #expect(keys.count == 2)
        #expect(keys[0] == keys[1])
        #expect(model.conversation.value?.turns.isEmpty == true)
    }

    // MARK: Refreshing while something newer happens

    /// A pull to refresh whose answer comes back only after a confirm finished: it is older than the confirm's own
    /// history, and showing it would offer the carried-out action again.
    @Test(arguments: [true, false])
    func `a refresh that a confirm overtook changes nothing, neither its answer nor its failure`(fails: Bool) async {
        let waiting = AssistantTest.turn(1, outcome: .preview, preview: AssistantTest.storePreview())
        let done = AssistantTest.turn(1, outcome: .confirmed, preview: AssistantTest.storePreview(status: .consumed))
        server.opening(turns: [waiting])
        let gate = HistoryGate()
        let model = AssistantTest.model { [server] in
            server.install(into: &$0)
            let history = $0.assistantClient.history
            $0.assistantClient.history = { store, id, before in
                await gate.pass()
                return try await history(store, id, before)
            }
        }
        await model.load()

        await gate.holdNext()
        let refresh = Task { await model.refresh() }
        await gate.waitUntilHeld()
        #expect(model.conversation.isLoading)
        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .success(AssistantHistory(turns: [done])))
        await model.confirm(previewID: "preview-1")
        #expect(model.preview("preview-1")?.status == .consumed)

        server.history(
            AssistantTest.conversationID,
            fails ? .failure(AssistantTest.networkError) : .success(AssistantHistory(turns: [waiting])),
        )
        await gate.release()
        await refresh.value

        #expect(server.historyReads.value.count == 3)
        #expect(model.preview("preview-1")?.status == .consumed)
        #expect(!model.conversation.isLoading)
        #expect(model.conversation.error == nil)
    }

    @Test func `of two refreshes the later one is shown, whichever answers first`() async {
        server.opening(turns: [AssistantTest.turn(1)])
        let gate = HistoryGate()
        let model = AssistantTest.model { [server] in
            server.install(into: &$0)
            let history = $0.assistantClient.history
            $0.assistantClient.history = { store, id, before in
                let page = try await history(store, id, before)
                await gate.pass()
                return page
            }
        }
        await model.load()

        server.history(
            AssistantTest.conversationID,
            .success(AssistantHistory(turns: [AssistantTest.turn(1), AssistantTest.turn(2)])),
            .success(AssistantHistory(turns: [AssistantTest.turn(1), AssistantTest.turn(2), AssistantTest.turn(3)])),
        )
        await gate.holdNext()
        let first = Task { await model.refresh() }
        await gate.waitUntilHeld()
        await model.refresh()
        await gate.release()
        await first.value

        #expect(model.conversation.value?.turns.map(\.id) == ["turn-1", "turn-2", "turn-3"])
        #expect(!model.conversation.isLoading)
    }

    // MARK: Earlier pages

    @Test func `earlier turns are read with nextBefore and put before the ones shown`() async {
        server.opening(turns: [AssistantTest.turn(3), AssistantTest.turn(4)], nextBefore: "turn-3")
        server.history(
            AssistantTest.conversationID,
            before: "turn-3",
            .success(AssistantHistory(turns: [AssistantTest.turn(1), AssistantTest.turn(2), AssistantTest.turn(3)])),
        )
        let model = model()
        await model.load()

        await model.loadEarlier()
        await model.loadEarlier()

        #expect(server.historyReads.value.map(\.before) == [nil, "turn-3"])
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-1", "turn-2", "turn-3", "turn-4"])
        #expect(model.conversation.value?.nextBefore == nil)
        #expect(model.earlier.error == nil)
    }

    @Test func `after a failed earlier read only the retry button reads again`() async {
        server.opening(turns: [AssistantTest.turn(3)], nextBefore: "turn-3")
        server.history(
            AssistantTest.conversationID,
            before: "turn-3",
            .failure(AssistantTest.networkError),
            .success(AssistantHistory(turns: [AssistantTest.turn(2)], nextBefore: "turn-2")),
        )
        let model = model()
        await model.load()

        await model.loadEarlier(automatic: true)
        #expect(model.earlier.error?.code == AppError.Code.network)
        await model.loadEarlier(automatic: true)
        #expect(server.historyReads.value.count == 2)

        await model.loadEarlier()
        #expect(model.earlier.error == nil)
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-2", "turn-3"])
        #expect(model.conversation.value?.nextBefore == "turn-2")
    }

    // MARK: History sheet and switching

    @Test func `the history sheet reads the conversation list each time`() async {
        let list = [
            AssistantConversation(id: AssistantTest.conversationID, createdAt: AssistantTest.now, lastMessageAt: AssistantTest.now),
            AssistantConversation(
                id: AssistantTest.otherConversationID,
                assistantType: "WORK_RECORD",
                createdAt: AssistantTest.now,
                lastMessageAt: AssistantTest.now,
            ),
        ]
        server.conversations(.failure(AssistantTest.networkError), .success(list))
        let model = model()

        await model.loadConversations()
        #expect(model.conversations.error != nil)
        await model.loadConversations()
        #expect(model.conversations.value == list)
        #expect(server.conversationReads.value == 2)
    }

    @Test func `a new conversation is opened with startNew and drops the draft, the names typed and the failed message`() async {
        server.opening(turns: [AssistantTest.turn(1)])
        server.open(.success(AssistantConversationRef(id: AssistantTest.otherConversationID)))
        let model = model()
        await model.load()
        model.draft = "还没发出去"
        model.confirmNames = ["preview-1": "Willow"]

        await model.startNewConversation()

        #expect(server.opens.value.map(\.startNew) == [false, true])
        #expect(server.opens.value[0].key != server.opens.value[1].key)
        #expect(model.conversation.value == AssistantModel.Conversation(id: AssistantTest.otherConversationID, turns: [], nextBefore: nil))
        #expect(model.draft.isEmpty)
        #expect(model.confirmNames.isEmpty)
        #expect(model.showsExamples)
        #expect(model.activity == nil)
    }

    @Test func `choosing another conversation selects it, then shows its history`() async {
        server.opening(turns: [AssistantTest.turn(1)])
        server.select(.success(AssistantConversationRef(id: AssistantTest.otherConversationID)))
        server.history(AssistantTest.otherConversationID, .success(AssistantHistory(turns: [AssistantTest.turn(7)], nextBefore: "turn-7")))
        let model = model()
        await model.load()

        let alreadyShown = await model.selectConversation(AssistantTest.conversationID)
        let shown = await model.selectConversation(AssistantTest.otherConversationID)

        #expect(alreadyShown)
        #expect(shown)
        #expect(server.selects.value.map(\.conversationID) == [AssistantTest.otherConversationID])
        #expect(model.conversation.value?.id == AssistantTest.otherConversationID)
        #expect(model.conversation.value?.turns.map(\.id) == ["turn-7"])
        #expect(model.conversation.value?.nextBefore == "turn-7")
    }

    @Test func `a refused select keeps the conversation and shows why`() async {
        server.opening(turns: [AssistantTest.turn(1)])
        server.select(.failure(AppError(kind: .forbidden, code: "FORBIDDEN", message: "无权查看这段对话")))
        let model = model()
        await model.load()

        let shown = await inChineseAsync { await model.selectConversation(AssistantTest.otherConversationID) }

        #expect(!shown)
        #expect(model.conversation.value?.id == AssistantTest.conversationID)
        #expect(model.toasts.current?.message == "无权查看这段对话")
    }

    // MARK: Examples

    @Test func `an empty conversation offers the example prompts; managers also get the finance ones`() async {
        server.opening(turns: [])
        let owner = model()
        let employee = model(membership: AssistantTest.employeeMembership)
        await owner.load()
        await employee.load()

        #expect(owner.showsExamples)
        inChinese {
            #expect(employee.examples == ["查询今天的记工", "查看本周排班"])
            #expect(owner.examples == ["查询今天的记工", "查看本周排班", "今天全店大费和小费是多少？", "还有谁的现金没有结清？"])
        }
        inEnglish {
            #expect(employee.examples == ["Show today's work records", "Show this week's schedule"])
        }

        owner.useExample(owner.examples[0])
        #expect(owner.draft == owner.examples[0])
        #expect(server.sends.value.isEmpty)
    }

    // MARK: History rows

    @Test func `history rows show the last message time on the store clock and the older assistants' kind`() {
        let work = AssistantConversation(
            id: "c",
            assistantType: "WORK_RECORD",
            createdAt: AssistantTest.now,
            lastMessageAt: AssistantTest.now,
        )
        inChinese {
            let label = ConversationLabel(work, timeZone: AssistantTest.newYork)
            #expect(label.title == "12月18日 周五 6:15 PM")
            #expect(label.kind == "记工历史")
            #expect(ConversationLabel.kind("STORE") == nil)
            #expect(ConversationLabel.kind("FINANCE") == "财务历史")
        }
        inEnglish {
            #expect(ConversationLabel(work, timeZone: AssistantTest.newYork).title == "Fri, Dec 18 6:15 PM")
            #expect(ConversationLabel.kind("WORK_RECORD") == "Work history")
        }
    }
}
