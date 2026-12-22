import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import Observation

/// The state of one record form (tech spec 9.6): the saved record, the draft the user edits, what may be done
/// with it, and the writes. `RecordEditorModel` creates it once the record is known. The editing, display and
/// write parts live in the `RecordFormModel+…` files.
@MainActor
@Observable
final class RecordFormModel {
    /// What the form edits.
    enum Kind: Equatable {
        /// A service record, new or saved.
        case detailed
        /// A new placeholder from a seed in `.placeholder` mode: only the time is chosen.
        case newPlaceholder
        /// A saved placeholder: it can only be deleted (and restored by the caller's undo).
        case placeholder
    }

    /// Why the form cannot be changed.
    enum ReadOnlyReason: Equatable {
        /// The business day is closed: `已日结`; owners and managers may ask to cancel the closing.
        case dayClosed(BusinessDate)
        /// An employee looking at a record of another day (`历史记录只读`).
        case history
    }

    let store: RecordEditorStore
    let kind: Kind
    let isNew: Bool
    /// The field to focus when the form appears (a chip's money area opens with 刷卡大费 focused).
    let initialFocus: RecordEditorFocus?
    /// The saved record; for a new record, the unsaved blank one. Replaced by the server's copy after a 409.
    private(set) var record: WorkRecord
    /// What the user typed and chose.
    var draft: RecordDraft
    /// The values the draft started from.
    private(set) var baseline: RecordBaseline
    /// The draft as the form opened, for `hasChanges`.
    private(set) var initialDraft: RecordDraft
    /// Set when a save or delete answered `BUSINESS_DAY_CLOSED`: the day the server says is closed.
    var blockedBusinessDate: BusinessDate?
    /// A write is running; the buttons wait.
    var isBusy = false
    /// The first tap of 删除记录 arms it for 3 seconds; the second tap within them deletes.
    var isDeleteArmed = false
    /// A write whose result is unknown (tech spec 7.6). The form is locked until it is retried with the same key.
    var uncertainWrite: RecordWrite?
    /// 关闭 or 取消日结后修改 was tapped with unsaved changes: the view asks whether to discard them.
    var isConfirmingDiscard = false
    /// 关闭 was tapped while `uncertainWrite` is set: the view asks whether to leave without retrying it.
    var isConfirmingUnconfirmedClose = false
    /// Counts successful writes, for the success haptic (design doc 4.6).
    var completedWrites = 0

    /// The closed day 放弃修改 hands to the caller when 取消日结后修改 asked the question; nil when 关闭 did.
    @ObservationIgnored var closedDayToCancel: BusinessDate?
    @ObservationIgnored var lastValidServiceDuration: Int
    @ObservationIgnored let routeDayClosed: Bool
    @ObservationIgnored var saveKey: IdempotencyKey
    @ObservationIgnored var deleteKey: IdempotencyKey
    @ObservationIgnored var disarmTask: Task<Void, Never>?
    @ObservationIgnored let toasts: ToastCenter
    @ObservationIgnored let finish: @MainActor (RecordEditorOutcome?) -> Void
    @ObservationIgnored @Dependency(\.workRecordClient) var workRecordClient
    @ObservationIgnored @Dependency(\.uuid) var uuid
    @ObservationIgnored @Dependency(\.continuousClock) var clock

    /// - Parameters:
    ///   - record: the saved record, or the blank record of a new one (`WorkRecord.blank`).
    ///   - isDayClosed: the caller's knowledge that the record's day is closed.
    ///   - initialServiceItemID / initialPriceOptionID: a new record's service and option from the seed.
    init(
        record: WorkRecord,
        isNew: Bool,
        kind: Kind = .detailed,
        isDayClosed: Bool,
        focus: RecordEditorFocus? = nil,
        initialServiceItemID: String? = nil,
        initialPriceOptionID: String? = nil,
        store: RecordEditorStore,
        toasts: ToastCenter,
        finish: @escaping @MainActor (RecordEditorOutcome?) -> Void,
    ) {
        @Dependency(\.uuid) var makeUUID
        let start = RecordFormStart(
            record: record,
            isNew: isNew,
            initialServiceItemID: initialServiceItemID,
            initialPriceOptionID: initialPriceOptionID,
            catalog: store.catalog,
            timeZone: store.timeZone,
        )
        self.record = record
        self.isNew = isNew
        self.kind = record.status == .placeholder ? .placeholder : kind
        self.store = store
        initialFocus = focus
        draft = start.draft
        initialDraft = start.draft
        baseline = start.baseline
        lastValidServiceDuration = start.lastValidServiceDuration
        routeDayClosed = isDayClosed
        saveKey = IdempotencyKey(uuid: makeUUID())
        deleteKey = IdempotencyKey(uuid: makeUUID())
        self.toasts = toasts
        self.finish = finish
    }

    /// Starts over from `record` (the server's latest copy after a 409): what the user typed is dropped.
    func refill(with record: WorkRecord) {
        let start = RecordFormStart(record: record, isNew: false, catalog: store.catalog, timeZone: store.timeZone)
        self.record = record
        draft = start.draft
        initialDraft = start.draft
        baseline = start.baseline
        lastValidServiceDuration = start.lastValidServiceDuration
        disarmDelete()
    }

    // MARK: - What may be done

    var readOnlyReason: ReadOnlyReason? {
        if let blockedBusinessDate { return .dayClosed(blockedBusinessDate) }
        if routeDayClosed { return .dayClosed(record.businessDate) }
        let isToday = record.businessDate == store.currentDay.businessDate
        if !isNew, !canWriteWorkRecord(role: store.role, isCurrentBusinessDay: isToday, isDayClosed: false) {
            return .history
        }
        return nil
    }

    /// Fields can be changed: not read-only, no write running or unresolved, and not a saved placeholder.
    var canEdit: Bool {
        readOnlyReason == nil && !isBusy && uncertainWrite == nil && kind != .placeholder
    }

    /// The save button is shown (new or saved service records, new placeholders).
    var canSave: Bool {
        readOnlyReason == nil && kind != .placeholder
    }

    /// The delete button is shown: saved records (placeholders too) that may be changed.
    var canDelete: Bool {
        !isNew && readOnlyReason == nil
    }

    /// Owners and managers may leave a closed day's record for the closing page (`取消日结后修改`).
    var canRequestCancelClosing: Bool {
        if case .dayClosed = readOnlyReason { return store.canManage }
        return false
    }

    /// The form differs from what it opened with (or was refilled with after a 409).
    var hasChanges: Bool {
        draft != initialDraft
    }

    /// Swiping the cover down would skip a question of `requestClose()` or leave a write running.
    var blocksInteractiveDismiss: Bool {
        hasChanges || isBusy || uncertainWrite != nil
    }
}
