import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
@testable import MNStrings
import MNTestSupport

/// Shared values and builders for the FeatureAssistant tests. Nothing here touches the network.
enum AssistantTest {
    nonisolated static let conversationID = "6a000000-0000-4000-8000-000000000001"
    nonisolated static let otherConversationID = "6a000000-0000-4000-8000-000000000002"
    static let newYork = TimeZone(identifier: "America/New_York") ?? .gmt
    /// 2026-12-18 6:15 PM in New York (`SampleData.serverTime`).
    static let now = SampleData.serverTime

    static var ownerMembership: MembershipSummary {
        SampleData.ownerMe.memberships[0]
    }

    static var employeeMembership: MembershipSummary {
        SampleData.employeeMe.memberships[0]
    }

    static let networkError = AppError(kind: .network, code: AppError.Code.network)
    static let refusal = AppError(kind: .validation, code: "AI_MESSAGE_INVALID", message: "消息不能为空")

    /// A model for `membership` with `configure`'s dependencies; the date, zone and UUIDs are fixed and the member has
    /// agreed to what the assistant sends.
    static func model(
        membership: MembershipSummary = ownerMembership,
        appActions: AppActions = .noop,
        _ configure: (inout DependencyValues) -> Void = { _ in },
    ) -> AssistantModel {
        withDependencies {
            $0.date.now = now
            $0.timeZone = newYork
            $0.uuid = .incrementing
            $0.assistantConsent = .inMemory([membership.id: AssistantConsent.version])
            configure(&$0)
        } operation: {
            let context = StoreContext(membership: membership, memberships: SampleData.ownerMe.memberships)
            return AssistantModel(context: context, toasts: ToastCenter(), appActions: appActions)
        }
    }

    /// A turn with id `turn-<n>`.
    static func turn(
        _ number: Int,
        text: String = "查询今天的记工",
        answer: String? = "今天有 9 笔记工。",
        outcome: AssistantTurnOutcome = .success,
        clientMessageID: String? = nil,
        preview: AssistantPreview? = nil,
        result: JSONValue? = nil,
    ) -> AssistantTurn {
        AssistantTurn(
            id: "turn-\(number)",
            clientMessageId: clientMessageID,
            text: text,
            answer: answer,
            outcome: outcome,
            createdAt: now,
            preview: preview,
            result: result,
        )
    }

    /// A store-action preview (`payload`), pending for ten more minutes unless told otherwise.
    static func storePreview(
        _ id: String = "preview-1",
        operation: String = "work_remove",
        status: AssistantPreviewStatus = .pending,
        expiresAt: Date = now.addingTimeInterval(600),
        confirmName: String? = nil,
    ) -> AssistantPreview {
        AssistantPreview(
            previewId: id,
            operation: operation,
            status: status,
            expiresAt: expiresAt,
            payload: AssistantPreview.Payload(params: ["recordId": "rec-1"], confirmName: confirmName),
        )
    }

    /// The changes published on the context's bus while `body` runs.
    static func changes(of model: AssistantModel, during body: () async -> Void) async -> [StoreChange] {
        let stream = model.context.changeBus.changes()
        await body()
        model.context.changeBus.stop()
        var changes: [StoreChange] = []
        for await change in stream {
            changes.append(change)
        }
        return changes
    }
}

/// Runs `body` with the App in Chinese or English (`MNStrings.$languageOverride`).
nonisolated(nonsending) func inChineseAsync<T>(_ body: nonisolated(nonsending) () async throws -> T) async rethrows -> T {
    try await MNStrings.$languageOverride.withValue(.chinese, operation: body)
}

nonisolated(nonsending) func inEnglishAsync<T>(_ body: nonisolated(nonsending) () async throws -> T) async rethrows -> T {
    try await MNStrings.$languageOverride.withValue(.english, operation: body)
}

func inChinese<T>(_ body: () throws -> T) rethrows -> T {
    try MNStrings.$languageOverride.withValue(.chinese, operation: body)
}

func inEnglish<T>(_ body: () throws -> T) rethrows -> T {
    try MNStrings.$languageOverride.withValue(.english, operation: body)
}

/// One request the fake client received.
nonisolated struct SentMessage: Equatable, Sendable {
    var conversationID: String
    var input: StoreAiTurnInput
    var key: IdempotencyKey
}

nonisolated struct Resolution: Equatable, Sendable {
    var previewID: String
    var confirm: StoreChatConfirmInput?
    var cancelLocale: AssistantLocale?
    var key: IdempotencyKey
}
