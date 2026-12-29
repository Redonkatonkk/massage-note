import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNStrings

// Sending and the confirm cards of `AssistantModel` (tech spec 9.12).

extension AssistantModel {

    // MARK: Sending

    /// Sends the draft (`send()` in `store-ai-chat.tsx`). On failure the history is read again: when it holds a turn
    /// with this `clientMessageId` the message did arrive and nothing more happens; otherwise the text goes back
    /// into an empty composer, and resending the same text reuses the `clientMessageId` (and, after an uncertain
    /// result, the idempotency key). Without the member's consent the draft stays and the consent sheet comes up.
    func send() async {
        guard canSend, let text = AssistantDraft.message(from: draft), let current = conversation.value else { return }
        guard hasConsent else { return askForConsent(before: .send) }
        let attachment = image
        draft = ""
        image = nil
        pendingText = text
        pendingImage = attachment != nil
        activity = .sending
        scrollToEndRequests += 1
        defer {
            pendingText = nil
            pendingImage = false
            activity = nil
        }
        let message = unsentMessage.flatMap {
            $0.conversationID == current.id && $0.text == text && $0.image == attachment ? $0 : nil
        }
            ?? UnsentMessage(
                conversationID: current.id,
                text: text,
                clientMessageID: uuid().uuidString.lowercased(),
                key: IdempotencyKey(uuid: uuid()),
                image: attachment,
            )
        unsentMessage = message
        let input = StoreAiTurnInput(text: text, locale: Self.locale, clientMessageId: message.clientMessageID, image: attachment)
        let outcome = await WriteOutcome.perform { [assistantClient, storeID] in
            try await assistantClient.send(storeID, current.id, input, message.key)
        }
        switch outcome {
        case let .succeeded(turn):
            unsentMessage = nil
            updateConversation(current.id) { conversation in
                conversation.turns = conversation.turns.filter { $0.id != turn.id } + [turn]
            }
            scrollToEndRequests += 1
            if Self.executedOperation(turn) != nil { announceStoreChange() }
        case let .uncertain(error), let .failed(error):
            await recoverUnsent(message, error: error, wasRefused: outcome.isRefusal)
        }
    }

    private func recoverUnsent(_ message: UnsentMessage, error: AppError, wasRefused: Bool) async {
        if error.isCancellation {
            unsentMessage?.isUncertain = true
            if draft.isEmpty { draft = message.text }
            image = message.image
            return
        }
        if let history = try? await assistantClient.history(storeID, message.conversationID, nil) {
            showHistory(history, of: message.conversationID)
            if let turn = history.turns.first(where: { $0.clientMessageId == message.clientMessageID }) {
                // It did arrive; the history shows its answer (or that it is still processing).
                unsentMessage = nil
                if Self.executedOperation(turn) != nil { announceStoreChange() }
                return
            }
        }
        if draft.isEmpty { draft = message.text }
        image = message.image
        if wasRefused {
            // Refused: the turn does not exist, so the same clientMessageId is safe; the key must be new.
            unsentMessage?.key = IdempotencyKey(uuid: uuid())
            unsentMessage?.isUncertain = false
            toasts.show(error)
        } else {
            // It may have run: the composer offers `重试`, which sends the same key.
            unsentMessage?.isUncertain = true
        }
    }

    /// The assistant changed the store: the calendar's marks may be wrong, and every other tab reads again (realtime
    /// changes alone keep the cached months).
    private func announceStoreChange() {
        context.calendar.invalidate()
        context.changeBus.publish(.full)
    }

    /// Puts an example prompt into the composer (not sent).
    func useExample(_ prompt: String) {
        draft = prompt
    }

    /// The store action a turn carried out (`result.operation`), which other tabs must read again.
    nonisolated static func executedOperation(_ turn: AssistantTurn) -> String? {
        guard let operation = turn.result?["operation"]?.stringValue, !operation.isEmpty else { return nil }
        return operation
    }

    // MARK: Confirm cards

    /// The latest copy of a preview in the conversation.
    func preview(_ id: String) -> AssistantPreview? {
        conversation.value?.turns.lazy
            .flatMap { ([$0.preview].compactMap { $0 }) + ($0.photoPreviews ?? []) }
            .first { $0.previewId == id }
    }

    /// The card's status as of now.
    func phase(of preview: AssistantPreview) -> PreviewPhase {
        PreviewPhase(preview, now: date.now)
    }

    /// Confirm and cancel are offered and enabled.
    func canResolve(_ preview: AssistantPreview) -> Bool {
        phase(of: preview).isActionable && !isLocked
    }

    /// A preview that asks for a name is confirmed only once the typed name matches it (the web compares the
    /// trimmed text; the server trims too).
    func confirmNameMatches(_ preview: AssistantPreview) -> Bool {
        guard let required = preview.payload?.confirmName else { return true }
        return confirmNames[preview.previewId, default: ""].trimmingCharacters(in: .whitespacesAndNewlines) == required
    }

    /// The confirm or cancel of this card whose result is unknown. The card offers `重试`, which sends it again with
    /// the same key.
    func uncertainResolution(of previewID: String) -> PreviewDecision? {
        if uncertainOperations.contains(Self.resolveOperation(previewID, confirming: true)) { return .confirm }
        if uncertainOperations.contains(Self.resolveOperation(previewID, confirming: false)) { return .cancel }
        return nil
    }

    /// `POST …/previews/:pid/confirm` with `{ confirm: true, locale, confirmName }`, then the history again.
    func confirm(previewID: String) async {
        await resolve(previewID: previewID, confirming: true)
    }

    /// `DELETE …/previews/:pid?locale`, then the history again.
    func cancel(previewID: String) async {
        await resolve(previewID: previewID, confirming: false)
    }

    /// Sends the card's uncertain confirm or cancel again with its key.
    func retryResolution(previewID: String) async {
        guard let decision = uncertainResolution(of: previewID) else { return }
        await resolve(previewID: previewID, confirming: decision == .confirm)
    }

    nonisolated static func resolveOperation(_ previewID: String, confirming: Bool) -> String {
        (confirming ? "confirm:" : "cancel:") + previewID
    }

    /// Port of `resolve()`: the history is read again after a confirm or cancel, whatever happened, except after a
    /// store deletion (which leaves the store) or its failure. A carried-out action is announced on the
    /// `StoreChangeBus` as `.full` so the other tabs read again.
    private func resolve(previewID: String, confirming: Bool) async {
        guard let current = conversation.value, let preview = preview(previewID), canResolve(preview) else { return }
        if confirming, !confirmNameMatches(preview) { return }
        activity = .resolving(previewID: previewID)
        defer { activity = nil }
        let confirmName = preview.payload?.confirmName == nil
            ? nil
            : confirmNames[previewID]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let deletesStore = confirming && preview.operation == "store_delete"
        let outcome = await write(Self.resolveOperation(previewID, confirming: confirming)) { [assistantClient, storeID] key in
            if confirming {
                let input = StoreChatConfirmInput(confirmName: confirmName, locale: Self.locale)
                try await assistantClient.confirmPreview(storeID, current.id, previewID, input, key)
            } else {
                try await assistantClient.cancelPreview(storeID, current.id, previewID, Self.locale, key)
            }
        }
        if deletesStore {
            if case .succeeded = outcome { await leaveDeletedStore() } else { showResolveFailure(outcome) }
            return
        }
        if confirming, case .succeeded = outcome { announceStoreChange() }
        var historyError: AppError?
        do {
            try await showHistory(assistantClient.history(storeID, current.id, nil), of: current.id)
        } catch {
            historyError = AppError(error)
        }
        if confirming, case .uncertain = outcome, let status = self.preview(previewID)?.status,
           status == .confirmed || status == .consumed {
            // The confirm did run: the history shows the action carried out.
            uncertainOperations.remove(Self.resolveOperation(previewID, confirming: true))
            announceStoreChange()
        }
        if outcome.error != nil {
            showResolveFailure(outcome)
        } else if let historyError {
            toasts.show(historyError)
        }
    }

    /// A refusal shows the server's reason; an uncertain result is shown on the card with `重试` (no toast).
    private func showResolveFailure(_ outcome: WriteOutcome<Void>) {
        if case let .failed(error) = outcome { toasts.show(error) }
    }

    /// The store is gone: read the account again (the web reloads its start page). `GET /me` no longer lists the
    /// store, so `AppFeature` opens another one (the last store, else the first, with its "store left" notice) or
    /// shows joining a store when there is none.
    private func leaveDeletedStore() async {
        _ = await appActions.reloadAccount()
    }
}

/// What the user chose on a confirm card.
enum PreviewDecision: Equatable {
    case confirm
    case cancel
}

extension WriteOutcome {
    /// The server refused it (`failed`): a new attempt needs a new key.
    var isRefusal: Bool {
        if case .failed = self { return true }
        return false
    }
}
