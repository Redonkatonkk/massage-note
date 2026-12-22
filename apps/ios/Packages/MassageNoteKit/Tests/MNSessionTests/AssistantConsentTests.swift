import MNSession
import Testing

/// `AssistantConsent`: whose answer it is, and which text it was given to.
struct AssistantConsentTests {
    @Test func `nobody agreed until they do, and one member's answer is not another's`() {
        let consent = AssistantConsent.inMemory()
        #expect(!consent.isGiven(by: "membership-1"))

        consent.give(by: "membership-1")
        #expect(consent.isGiven(by: "membership-1"))
        // Another person on the same phone, or the same person in another store.
        #expect(!consent.isGiven(by: "membership-2"))

        consent.give(by: "membership-2")
        consent.withdraw(by: "membership-1")
        #expect(!consent.isGiven(by: "membership-1"))
        #expect(consent.isGiven(by: "membership-2"))
    }

    @Test func `an answer to an older text does not count for the text of today`() {
        let consent = AssistantConsent.inMemory(["membership-1": AssistantConsent.version - 1])
        #expect(!consent.isGiven(by: "membership-1"))

        consent.give(by: "membership-1")
        #expect(consent.agreedVersion("membership-1") == AssistantConsent.version)
        #expect(consent.isGiven(by: "membership-1"))
    }
}
