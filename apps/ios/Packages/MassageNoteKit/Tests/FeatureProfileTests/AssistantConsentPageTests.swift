import Dependencies
@testable import FeatureProfile
import Foundation
import MNModels
import MNSession
import MNSharedUI
@testable import MNStrings
import MNTestSupport
import Testing

/// `AI 助手数据共享` in 我的 (App Review Guideline 5.1.2(i)): the answer given in the 助手 tab and `撤回同意`.
struct AssistantConsentPageTests {
    let consent = AssistantConsent.inMemory()
    let spy = ProfileSpy()
    private let helen = SampleData.ownerMe.memberships[0]
    private let mei = SampleData.employeeMe.memberships[0]

    private func model(_ membership: MembershipSummary, memberships: [MembershipSummary]? = nil) -> ProfileModel {
        withDependencies {
            spy.install(&$0)
            $0.date = .constant(SampleData.serverTime)
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.assistantConsent = consent
        } operation: {
            ProfileModel(context: StoreContext(membership: membership, memberships: memberships ?? [membership]), toasts: ToastCenter())
        }
    }

    private func inChinese<T>(_ body: () -> T) -> T {
        MNStrings.$languageOverride.withValue(.chinese, operation: body)
    }

    @Test func `a member who has not agreed, or only to an older text, sees it is off`() {
        #expect(inChinese { model(helen).assistantConsentText } == "未同意")

        consent.save(AssistantConsent.version - 1, helen.id)
        #expect(!model(helen).hasAssistantConsent)
    }

    @Test func `an answer given in the other tab shows when the page comes back, and only to that member`() async {
        let model = model(helen)
        await model.appear()
        #expect(!model.hasAssistantConsent)

        consent.give(by: helen.id)
        await model.appear()
        #expect(inChinese { model.assistantConsentText } == "已同意")
        #expect(spy.meReads.value == 1) // the account is not read again for it
        #expect(!self.model(mei).hasAssistantConsent)
    }

    @Test func `a consent given in another store of the account shows here too, so that it can be taken back`() {
        var otherStore = helen
        otherStore.id = "7b000000-0000-4000-8000-000000000099"
        consent.give(by: otherStore.id)

        let model = model(helen, memberships: [helen, otherStore])
        #expect(model.hasAssistantConsent)

        model.withdrawAssistantConsent()
        #expect(!model.hasAssistantConsent)
        #expect(!consent.isGiven(by: otherStore.id))
    }

    @Test func `withdrawing counts for every store of the account at once, and for nobody else`() {
        var otherStore = helen
        otherStore.id = "7b000000-0000-4000-8000-000000000099"
        for membership in [helen, otherStore, mei] {
            consent.give(by: membership.id)
        }
        let model = model(helen, memberships: [helen, otherStore])
        #expect(model.hasAssistantConsent)

        model.withdrawAssistantConsent()

        #expect(!model.hasAssistantConsent)
        #expect(!consent.isGiven(by: helen.id))
        #expect(!consent.isGiven(by: otherStore.id))
        #expect(consent.isGiven(by: mei.id))
    }
}
