import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels

/// A scripted `AssistantClient` that records every request. Each endpoint answers from a queue: the first queued
/// answer is used and removed, except the last one, which keeps answering until new answers are queued. An
/// endpoint with nothing queued throws `NOTHING_SCRIPTED`.
final nonisolated class FakeAssistantServer: Sendable {
    struct OpenCall: Equatable, Sendable {
        var startNew: Bool
        var key: IdempotencyKey
    }

    struct HistoryRead: Equatable, Sendable {
        var conversationID: String
        var before: String?
    }

    struct SelectCall: Equatable, Sendable {
        var conversationID: String
        var key: IdempotencyKey
    }

    let opens = LockIsolated<[OpenCall]>([])
    let selects = LockIsolated<[SelectCall]>([])
    let historyReads = LockIsolated<[HistoryRead]>([])
    let sends = LockIsolated<[SentMessage]>([])
    let resolutions = LockIsolated<[Resolution]>([])
    let conversationReads = LockIsolated(0)

    private let openAnswers = LockIsolated(Script<AssistantConversationRef>())
    private let selectAnswers = LockIsolated(Script<AssistantConversationRef>())
    private let historyAnswers = LockIsolated<[String: Script<AssistantHistory>]>([:])
    private let sendAnswers = LockIsolated(Script<AssistantTurn>())
    private let resolveAnswers = LockIsolated(Script<Void>())
    private let conversationAnswers = LockIsolated(Script<[AssistantConversation]>())

    func open(_ answers: Result<AssistantConversationRef, AppError>...) {
        openAnswers.withValue { $0.add(answers) }
    }

    func select(_ answers: Result<AssistantConversationRef, AppError>...) {
        selectAnswers.withValue { $0.add(answers) }
    }

    /// Answers for `history(conversationID, before)`.
    func history(_ conversationID: String, before: String? = nil, _ answers: Result<AssistantHistory, AppError>...) {
        historyAnswers.withValue { $0[Self.historyKey(conversationID, before), default: Script()].add(answers) }
    }

    func send(_ answers: Result<AssistantTurn, AppError>...) {
        sendAnswers.withValue { $0.add(answers) }
    }

    /// Answers for both confirm and cancel.
    func resolve(_ answers: Result<Void, AppError>...) {
        resolveAnswers.withValue { $0.add(answers) }
    }

    func conversations(_ answers: Result<[AssistantConversation], AppError>...) {
        conversationAnswers.withValue { $0.add(answers) }
    }

    /// Opening the tab: `open` returns `conversationID`, whose newest page is `turns`.
    func opening(_ conversationID: String = AssistantTest.conversationID, turns: [AssistantTurn], nextBefore: String? = nil) {
        open(.success(AssistantConversationRef(id: conversationID)))
        history(conversationID, .success(AssistantHistory(turns: turns, nextBefore: nextBefore)))
    }

    func install(into dependencies: inout DependencyValues) {
        dependencies.assistantClient.open = { [self] _, input, key in
            opens.withValue { $0.append(OpenCall(startNew: input.startNew, key: key)) }
            return try Self.next(openAnswers).get()
        }
        dependencies.assistantClient.select = { [self] _, conversationID, key in
            selects.withValue { $0.append(SelectCall(conversationID: conversationID, key: key)) }
            return try Self.next(selectAnswers).get()
        }
        dependencies.assistantClient.history = { [self] _, conversationID, before in
            historyReads.withValue { $0.append(HistoryRead(conversationID: conversationID, before: before)) }
            let key = Self.historyKey(conversationID, before)
            let answer = historyAnswers.withValue { $0[key]?.next() }
            guard let answer else { throw AppError(kind: .unknown, code: "NO_HISTORY_SCRIPTED_\(key)") }
            return try answer.get()
        }
        dependencies.assistantClient.send = { [self] _, conversationID, input, key in
            sends.withValue { $0.append(SentMessage(conversationID: conversationID, input: input, key: key)) }
            return try Self.next(sendAnswers).get()
        }
        dependencies.assistantClient.confirmPreview = { [self] _, _, previewID, input, key in
            resolutions.withValue { $0.append(Resolution(previewID: previewID, confirm: input, key: key)) }
            try Self.next(resolveAnswers).get()
        }
        dependencies.assistantClient.cancelPreview = { [self] _, _, previewID, locale, key in
            resolutions.withValue { $0.append(Resolution(previewID: previewID, cancelLocale: locale, key: key)) }
            try Self.next(resolveAnswers).get()
        }
        dependencies.assistantClient.conversations = { [self] _ in
            conversationReads.withValue { $0 += 1 }
            return try Self.next(conversationAnswers).get()
        }
    }

    private static func historyKey(_ conversationID: String, _ before: String?) -> String {
        conversationID + "|" + (before ?? "")
    }

    private static func next<Value>(_ script: LockIsolated<Script<Value>>) throws -> Result<Value, AppError> {
        guard let answer = script.withValue({ $0.next() }) else { throw AppError(kind: .unknown, code: "NOTHING_SCRIPTED") }
        return answer
    }
}

/// The answers of one endpoint.
nonisolated struct Script<Value: Sendable>: Sendable {
    private var answers: [Result<Value, AppError>] = []
    /// The only answer left has answered at least once: new answers replace it.
    private var lastWasUsed = false

    mutating func add(_ more: [Result<Value, AppError>]) {
        if lastWasUsed { answers.removeAll() }
        lastWasUsed = false
        answers += more
    }

    mutating func next() -> Result<Value, AppError>? {
        guard let first = answers.first else { return nil }
        if answers.count > 1 { answers.removeFirst() } else { lastWasUsed = true }
        return first
    }
}

/// Holds one history read until the test lets it go.
actor HistoryGate {
    private var holdsNext = false
    private var held: CheckedContinuation<Void, Never>?
    private var watcher: CheckedContinuation<Void, Never>?

    func holdNext() {
        holdsNext = true
    }

    /// Called by every read; the held one waits for `release()`.
    func pass() async {
        guard holdsNext else { return }
        holdsNext = false
        await withCheckedContinuation { continuation in
            held = continuation
            watcher?.resume()
            watcher = nil
        }
    }

    func waitUntilHeld() async {
        guard held == nil else { return }
        await withCheckedContinuation { watcher = $0 }
    }

    func release() {
        held?.resume()
        held = nil
    }
}
