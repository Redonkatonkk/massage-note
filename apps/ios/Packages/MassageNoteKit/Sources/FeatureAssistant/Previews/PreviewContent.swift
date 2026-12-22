import Foundation
import MNCore
import MNModels
import MNStrings

/// What a preview card shows: a store action's command (previews with `payload`) as `StoreActionRows` writes it for a
/// person, or an older work-record preview (`target` / `after`), ported from `AiPreviewCard`
/// (`apps/web/app/ai-preview-card.tsx`).
nonisolated struct PreviewContent: Equatable, Sendable {
    /// The action, e.g. `新增记工`; unknown operations show their code with spaces.
    var title: String
    /// The item or member the action is about (`payload.targetName`).
    var subtitle: String?
    var rows: [PreviewRow]
    /// Older previews' warnings.
    var warnings: [String]
    /// Deletes, removes, transfers or cancels something: the confirm button is drawn in the negative color.
    var isDangerous: Bool
    /// The text the user must type before confirming (deleting a store).
    var confirmName: String?
    /// An older work-record preview.
    var isWorkRecord: Bool

    init(_ preview: AssistantPreview, context: PreviewContext) {
        if let payload = preview.payload {
            title = AssistantActions.name(preview.operation)
            subtitle = payload.targetName
            rows = Self.storeRows(preview.operation, payload, context: context)
            warnings = []
            isDangerous = preview.operation.contains(#/remove|delete|transfer|_cancel$/#)
            confirmName = payload.confirmName
            isWorkRecord = false
        } else {
            title = AssistantActions.name(preview.operation)
            subtitle = nil
            rows = WorkRecordPreview.rows(preview, timeZone: context.timeZone, employee: context.employee)
            warnings = preview.warnings ?? []
            isDangerous = preview.operation == "DELETE_WORK_RECORD"
            confirmName = nil
            isWorkRecord = true
        }
    }

    private static func storeRows(_ operation: String, _ payload: AssistantPreview.Payload, context: PreviewContext) -> [PreviewRow] {
        var context = context
        // The server names the new owner itself, for a member list that is not read yet.
        if let target = payload.targetName, let id = payload.data["newOwnerMembershipId"]?.stringValue {
            context.names.members[id.lowercased()] = target
        }
        return StoreActionRows(operation: operation, payload: payload, context: context).rows
    }
}

/// Where a preview stands for the card: its status pill and whether it can still be confirmed.
nonisolated enum PreviewPhase: Equatable, Sendable {
    /// `PENDING` and not expired: confirm and cancel are offered.
    case pending
    /// `CONFIRMED`: the server is carrying it out.
    case executing
    /// `CONSUMED`.
    case saved
    case cancelled
    /// `EXPIRED`, or `PENDING` past `expiresAt`.
    case expired
    /// A status this App does not know.
    case other(String)

    init(_ preview: AssistantPreview, now: Date) {
        switch preview.status {
        case .pending: self = preview.expiresAt > now ? .pending : .expired
        case .confirmed: self = .executing
        case .consumed: self = .saved
        case .cancelled: self = .cancelled
        case .expired: self = .expired
        case .unknown: self = .other(preview.status.rawValue)
        }
    }

    var isActionable: Bool {
        self == .pending
    }

    /// The pill text. A pending work-record preview says `尚未写入` as the web's older card does.
    func text(isWorkRecord: Bool) -> String {
        switch self {
        case .pending: if isWorkRecord { tr("尚未写入") } else { tr("待确认") }
        case .executing: tr("执行中")
        case .saved: tr("已执行")
        case .cancelled: tr("已放弃")
        case .expired: tr("已过期")
        case let .other(status): status
        }
    }
}
