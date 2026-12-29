import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// The assistant tab (tech spec 9.12), ported from `StoreAiChat` in `apps/web/app/store-ai-chat.tsx`: one
/// conversation of turns, sending with recovery by `clientMessageId`, new and earlier conversations, confirm cards
/// and the voice button. Not refreshed by realtime changes (tech spec 8.4); pull to refresh or the `刷新` button
/// of a turn that is still processing read the history again. Sending, confirming and cancelling are in
/// `AssistantModel+Writes.swift`, the names on the confirm cards in `AssistantModel+Previews.swift`, the voice button
/// in `AssistantModel+Voice.swift`, the consent both sending and the voice button need in `AssistantModel+Consent.swift`.
@MainActor
@Observable
final class AssistantModel {
    /// The conversation on screen: its id, the turns read so far (oldest first) and the cursor of older ones.
    struct Conversation: Equatable, Sendable {
        var id: String
        var turns: [AssistantTurn]
        var nextBefore: String?
    }

    /// The write in progress. One at a time, as the web's `busy`.
    enum Activity: Equatable {
        case sending
        case resolving(previewID: String)
        /// Opening a new conversation (nil) or another one.
        case switching(conversationID: String?)
    }

    /// The conversation, read by `load()` (open, then history).
    var conversation: Loadable<Conversation> = .idle
    /// Reading the page of turns before the first one shown.
    var earlier: Loadable<Void> = .loaded(())
    /// The conversation list of the history sheet.
    var conversations: Loadable<[AssistantConversation]> = .idle
    /// The message being sent, shown as the last user bubble until the answer arrives.
    var pendingText: String?
    var activity: Activity? {
        didSet {
            if activity != nil { abandonHistoryRead() }
        }
    }

    /// Bumped whenever the conversation should scroll to its last turn.
    var scrollToEndRequests = 0
    /// The composer's text, never longer than `AssistantDraft.maxLength`.
    var draft = "" {
        didSet {
            let clamped = AssistantDraft.clamped(draft)
            if clamped != draft { draft = clamped }
        }
    }

    /// The records the confirm cards name only by id, by preview id.
    var previewReferences: [String: PreviewReferences] = [:]
    /// The names typed into confirm cards that require one, by preview id.
    var confirmNames: [String: String] = [:]
    /// The message whose send failed: resending the same text reuses its `clientMessageId` (and its key when the
    /// result was uncertain), so the server returns the turn it may already have.
    var unsentMessage: UnsentMessage?
    var image: StoreAiImage?
    var isLoadingImage = false
    var pendingImage = false
    /// Writes whose result is unknown (`confirm:<previewId>`, `cancel:<previewId>`, `open`, `new`,
    /// `select:<id>`); their retry reuses the key kept in `keys`.
    var uncertainOperations: Set<String> = []
    /// The consent sheet is up.
    var isConsentPresented = false
    /// What goes on after the consent sheet closes with a consent.
    @ObservationIgnored var actionAwaitingConsent: ActionAwaitingConsent?
    let voice: VoiceInputModel
    let context: StoreContext
    let toasts: ToastCenter
    let appActions: AppActions

    @ObservationIgnored @Dependency(\.assistantClient) var assistantClient
    @ObservationIgnored @Dependency(\.workRecordClient) var workRecordClient
    @ObservationIgnored @Dependency(\.salesClient) var salesClient
    @ObservationIgnored @Dependency(\.boardClient) var boardClient
    @ObservationIgnored @Dependency(\.date) var date
    @ObservationIgnored @Dependency(\.uuid) var uuid
    @ObservationIgnored @Dependency(\.apiEnvironment) var apiEnvironment
    @ObservationIgnored @Dependency(\.assistantConsent) var consent
    /// The conversation `open` returned, kept so a retried load reads its history without opening again.
    @ObservationIgnored var openedID: String?
    /// Idempotency keys of writes in progress or with an uncertain result, by operation (tech spec 7.6).
    @ObservationIgnored var keys: [String: IdempotencyKey] = [:]
    @ObservationIgnored var voiceTask: Task<Void, Never>?
    /// Bumped by every history read and write that starts and whenever the turns are replaced. A read that finds
    /// another number when it returns is older than what is on screen, and its answer is dropped.
    @ObservationIgnored private var historyGeneration = 0

    init(context: StoreContext, toasts: ToastCenter, appActions: AppActions = .noop) {
        self.context = context
        self.toasts = toasts
        self.appActions = appActions
        voice = VoiceInputModel(storeID: context.storeID)
    }

    var storeID: String {
        context.storeID
    }

    /// The language the assistant answers in (tech spec 11.3).
    static var locale: AssistantLocale {
        MNStrings.isChinese ? .zhCN : .enUS
    }

    /// The web site, against which relative links in answers resolve.
    var siteURL: URL {
        apiEnvironment.siteURL
    }

    /// The web assistant of this store, for the flows the App leaves to the web (a data import).
    var webAssistantURL: URL {
        var components = URLComponents(url: siteURL.appending(path: "assistant"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "store", value: storeID)]
        return components?.url ?? siteURL
    }

    /// A turn is still being answered: sending waits for the `刷新` button (no polling, tech spec 9.12).
    var isProcessing: Bool {
        conversation.value?.turns.contains { $0.outcome == .processing } ?? false
    }

    /// Sending, confirming and switching are off: a write is running, nothing is loaded yet, or a turn is processing.
    var isLocked: Bool {
        activity != nil || conversation.value == nil || isProcessing
    }

    var canSend: Bool {
        AssistantDraft.message(from: draft) != nil && !isLocked && !voice.isActive && !isLoadingImage
    }

    /// The last send's result is unknown and the composer still holds that text: offer `重试` (same key).
    var offersSendRetry: Bool {
        guard let unsentMessage, unsentMessage.isUncertain else { return false }
        return AssistantDraft.message(from: draft) == unsentMessage.text && image == unsentMessage.image
            && conversation.value?.id == unsentMessage.conversationID
    }

    /// The new and history buttons wait for a running write and for the first load.
    var canSwitchConversation: Bool {
        activity == nil && !isLoadingImage && (conversation.value != nil || conversation.error != nil)
    }

    /// An empty conversation offers the example prompts.
    var showsExamples: Bool {
        conversation.value?.turns.isEmpty == true && pendingText == nil
    }

    /// Tappable prompts for an empty conversation (the web's `quick` lists); the finance ones for owners and managers.
    var examples: [String] {
        var prompts = [tr("查询今天的记工"), tr("查看本周排班")]
        if context.canManage { prompts += [tr("今天全店大费和小费是多少？"), tr("还有谁的现金没有结清？")] }
        return prompts
    }

    // MARK: Reading

    /// The first read, when the tab first shows (or after a cancelled first read).
    func start() async {
        switch conversation {
        case .idle: await load()
        case let .failed(error, previous) where error.isCancellation && previous == nil: await load()
        default: break
        }
    }

    /// `open({ startNew: false })` (the newest conversation, created when there is none), then its history.
    func load() async {
        let generation = beginHistoryRead()
        do {
            let id = try await openedConversation()
            let history = try await assistantClient.history(storeID, id, nil)
            guard generation == historyGeneration else { return }
            show(Conversation(id: id, turns: history.turns, nextBefore: history.nextBefore))
        } catch {
            guard generation == historyGeneration else { return }
            conversation = conversation.failing(error)
        }
    }

    /// Reads the newest page of the conversation again (pull to refresh, `刷新`). Skipped while a write runs, and
    /// dropped, failure included, when a write starts before the answer is here: the write's own result replaces the
    /// turns, and an answer from before it would show a carried-out card as waiting again.
    func refresh() async {
        guard activity == nil else { return }
        guard let current = conversation.value else { return await load() }
        let generation = beginHistoryRead()
        do {
            let history = try await assistantClient.history(storeID, current.id, nil)
            guard generation == historyGeneration else { return }
            show(Conversation(id: current.id, turns: history.turns, nextBefore: history.nextBefore))
        } catch {
            guard generation == historyGeneration else { return }
            conversation = conversation.failing(error)
        }
    }

    private func beginHistoryRead() -> Int {
        conversation = conversation.reloading
        historyGeneration += 1
        return historyGeneration
    }

    /// A write overtakes the history read in progress, if any: what is shown stays, and the read's answer is ignored.
    private func abandonHistoryRead() {
        historyGeneration += 1
        if case let .loading(previous?) = conversation { conversation = .loaded(previous) }
    }

    /// The page before the first turn shown. `automatic` (the top of the list came into view) does nothing after a
    /// failure, so only the retry button reads again.
    func loadEarlier(automatic: Bool = false) async {
        guard let current = conversation.value, let before = current.nextBefore, !earlier.isLoading else { return }
        if automatic, earlier.error != nil { return }
        earlier = earlier.reloading
        do {
            let page = try await assistantClient.history(storeID, current.id, before)
            updateConversation(current.id) { conversation in
                guard conversation.nextBefore == before else { return }
                let shown = Set(conversation.turns.map(\.id))
                conversation.turns = page.turns.filter { !shown.contains($0.id) } + conversation.turns
                conversation.nextBefore = page.nextBefore
            }
            earlier = .loaded(())
        } catch {
            earlier = earlier.failing(error)
        }
    }

    /// The history sheet's list, newest first.
    func loadConversations() async {
        conversations = conversations.reloading
        do {
            conversations = try await .loaded(assistantClient.conversations(storeID))
        } catch {
            conversations = conversations.failing(error)
        }
    }

    // MARK: Switching

    /// `open({ startNew: true })`: an empty conversation; the draft and a recording are dropped as on the web.
    func startNewConversation() async {
        guard canSwitchConversation else { return }
        cancelVoice()
        activity = .switching(conversationID: nil)
        defer { activity = nil }
        let outcome = await write("new") { [assistantClient, storeID] key in
            try await assistantClient.open(storeID, StoreChatOpenInput(startNew: true), key)
        }
        guard case let .succeeded(reference) = outcome else { return showFailure(outcome) }
        openedID = reference.id
        unsentMessage = nil
        draft = ""
        image = nil
        confirmNames = [:]
        conversations = .idle
        show(Conversation(id: reference.id, turns: [], nextBefore: nil))
    }

    /// `select`, then the history of another conversation. True when it is now shown (the sheet closes).
    func selectConversation(_ id: String) async -> Bool {
        if conversation.value?.id == id { return true }
        guard canSwitchConversation else { return false }
        cancelVoice()
        activity = .switching(conversationID: id)
        defer { activity = nil }
        let outcome = await write("select:\(id)") { [assistantClient, storeID] key in
            try await assistantClient.select(storeID, id, key)
        }
        guard case .succeeded = outcome else {
            showFailure(outcome)
            return false
        }
        do {
            let history = try await assistantClient.history(storeID, id, nil)
            openedID = id
            image = nil
            confirmNames = [:]
            show(Conversation(id: id, turns: history.turns, nextBefore: history.nextBefore))
            return true
        } catch {
            toasts.show(AppError(error))
            return false
        }
    }

    // MARK: Helpers shared with the writes

    func show(_ value: Conversation) {
        historyGeneration += 1
        conversation = .loaded(value)
        earlier = .loaded(())
        scrollToEndRequests += 1
    }

    /// Replaces the shown turns with a fresh newest page (the web's `updateHistory`).
    func showHistory(_ history: AssistantHistory, of id: String) {
        guard conversation.value?.id == id else { return }
        show(Conversation(id: id, turns: history.turns, nextBefore: history.nextBefore))
    }

    /// Changes the conversation in whatever state it is, when it is still conversation `id`.
    func updateConversation(_ id: String, _ change: (inout Conversation) -> Void) {
        switch conversation {
        case var .loaded(value) where value.id == id:
            change(&value)
            conversation = .loaded(value)
        case var .loading(value?) where value.id == id:
            change(&value)
            conversation = .loading(previous: value)
        case .failed(let error, var value?) where value.id == id:
            change(&value)
            conversation = .failed(error, previous: value)
        default:
            break
        }
    }

    /// Runs a write with the key kept for `operation`. The key is dropped unless the result was uncertain, so a
    /// retry of an uncertain write sends the same key and a new attempt after a refusal a new one (tech spec 7.6).
    func write<Value: Sendable>(
        _ operation: String,
        _ body: (IdempotencyKey) async throws -> Value,
    ) async -> WriteOutcome<Value> {
        let key = keys[operation] ?? IdempotencyKey(uuid: uuid())
        keys[operation] = key
        let outcome = await WriteOutcome.perform { try await body(key) }
        switch outcome {
        case let .uncertain(error):
            if !error.isCancellation { uncertainOperations.insert(operation) }
        case .succeeded, .failed:
            keys[operation] = nil
            uncertainOperations.remove(operation)
        }
        return outcome
    }

    /// The toast of a failed write: `网络不稳定，结果未确认` when it may have run, else the server's reason.
    func showFailure(_ outcome: WriteOutcome<some Sendable>) {
        switch outcome {
        case .succeeded: break
        case let .uncertain(error) where !error.isCancellation: toasts.show(tr("网络不稳定，结果未确认"), style: .error)
        case let .uncertain(error), let .failed(error): toasts.show(error)
        }
    }

    private func openedConversation() async throws -> String {
        if let openedID { return openedID }
        let outcome = await write("open") { [assistantClient, storeID] key in
            try await assistantClient.open(storeID, StoreChatOpenInput(startNew: false), key)
        }
        switch outcome {
        case let .succeeded(reference):
            openedID = reference.id
            return reference.id
        case let .uncertain(error), let .failed(error):
            throw error
        }
    }
}

/// A message whose send failed, kept for its retry.
struct UnsentMessage: Equatable {
    var conversationID: String
    var text: String
    var clientMessageID: String
    var key: IdempotencyKey
    var image: StoreAiImage? = nil
    /// The server may have the turn: the retry must reuse `key` (tech spec 7.6).
    var isUncertain = false
}
