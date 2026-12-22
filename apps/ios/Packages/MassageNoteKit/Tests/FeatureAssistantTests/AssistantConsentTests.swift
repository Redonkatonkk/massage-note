import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
@testable import MNStrings
import Testing

/// App Review Guideline 5.1.2(i): no question goes to another company's AI before this member agreed. The microphone is
/// in `VoiceInputModelTests`.
struct AssistantConsentTests {
    let server = FakeAssistantServer()
    let consent = AssistantConsent.inMemory()

    /// The page with its history read and a question typed; nobody has agreed yet.
    private func model(_ turn: AssistantTurn = AssistantTest.turn(1)) async -> AssistantModel {
        server.opening(turns: [turn])
        let model = AssistantTest.model { [server, consent] in
            server.install(into: &$0)
            $0.assistantConsent = consent
        }
        await model.start()
        model.draft = "查询今天的记工"
        return model
    }

    @Test func `the first message asks and is not sent; after agreeing it goes out once, without another tap`() async {
        let model = await model()
        server.send(.success(AssistantTest.turn(2)))

        await model.send()
        #expect(model.isConsentPresented)
        #expect(server.sends.value.isEmpty)
        #expect(model.draft == "查询今天的记工")
        #expect(model.activity == nil)

        model.giveConsent()
        #expect(!model.isConsentPresented)
        await model.consentSheetClosed()
        await model.consentSheetClosed()
        #expect(server.sends.value.map(\.input.text) == ["查询今天的记工"])
        #expect(model.draft.isEmpty)

        model.draft = "查看本周排班"
        await model.send()
        #expect(!model.isConsentPresented)
        #expect(server.sends.value.count == 2)
    }

    @Test func `not now sends nothing, keeps the message, and the next tap asks again`() async {
        let model = await model()

        await model.send()
        model.isConsentPresented = false // `暂不使用` and a swipe only close the sheet
        await model.consentSheetClosed()
        #expect(server.sends.value.isEmpty)
        #expect(model.draft == "查询今天的记工")
        #expect(consent.agreedVersion(AssistantTest.ownerMembership.id) == nil)

        await model.send()
        #expect(model.isConsentPresented)
        #expect(server.sends.value.isEmpty)
    }

    @Test func `another member's consent and one to an older text do not count`() async {
        consent.give(by: AssistantTest.employeeMembership.id)
        consent.save(AssistantConsent.version - 1, AssistantTest.ownerMembership.id)
        let model = await model()

        await model.send()

        #expect(model.isConsentPresented)
        #expect(server.sends.value.isEmpty)
    }

    /// 我的 takes the consent back while this page is still there.
    @Test func `after the consent is withdrawn the next message asks, and the retry of an unconfirmed one too`() async {
        consent.give(by: AssistantTest.ownerMembership.id)
        let model = await model()
        server.send(.failure(AssistantTest.networkError), .success(AssistantTest.turn(2)))
        await model.send()
        #expect(model.offersSendRetry)

        consent.withdraw(by: AssistantTest.ownerMembership.id)
        await model.send()
        #expect(model.isConsentPresented)
        #expect(server.sends.value.count == 1)

        model.giveConsent()
        await model.consentSheetClosed()
        let sent = server.sends.value
        #expect(sent.count == 2)
        #expect(sent.first == sent.last) // the same key, text and clientMessageId
    }

    @Test(arguments: [true, false])
    func `reading the conversations and answering a card need no consent`(confirms: Bool) async {
        let preview = AssistantTest.storePreview()
        server.conversations(.success([]))
        server.resolve(.success(()))
        let model = await model(AssistantTest.turn(1, outcome: .preview, preview: preview))

        await model.refresh()
        await model.loadConversations()
        if confirms { await model.confirm(previewID: preview.previewId) } else { await model.cancel(previewID: preview.previewId) }

        #expect(model.conversations.value?.isEmpty == true)
        #expect(server.resolutions.value.map(\.previewID) == [preview.previewId])
        #expect(!model.isConsentPresented)
    }
}
