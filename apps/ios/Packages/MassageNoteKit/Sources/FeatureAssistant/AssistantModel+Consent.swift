import MNSession

// The consent `AssistantModel` needs before a question or a recording goes to another company's AI (`AssistantConsent`).
// Reading conversations and answering a confirm card send nothing there, so they work without it.

extension AssistantModel {
    /// What was tapped when the consent sheet came up.
    enum ActionAwaitingConsent: Equatable {
        case send
        case voice
    }

    /// This member agreed to the text as it reads now.
    var hasConsent: Bool {
        consent.isGiven(by: context.membershipID)
    }

    /// Shows the consent sheet instead of doing `action`.
    func askForConsent(before action: ActionAwaitingConsent) {
        actionAwaitingConsent = action
        isConsentPresented = true
    }

    /// `同意并继续`: saves the consent and closes the sheet; `consentSheetClosed()` goes on.
    func giveConsent() {
        consent.give(by: context.membershipID)
        isConsentPresented = false
    }

    /// The sheet is gone. After `同意并继续` the one action that asked goes on, so nobody has to tap twice; it waits for
    /// the sheet because SwiftUI drops an alert (the microphone's settings hint) shown while a sheet still closes. After
    /// `暂不使用` or a swipe nothing is sent and the draft stays.
    func consentSheetClosed() async {
        guard let action = actionAwaitingConsent else { return }
        actionAwaitingConsent = nil
        guard hasConsent else { return }
        switch action {
        case .send: await send()
        case .voice: startVoice()
        }
    }
}
