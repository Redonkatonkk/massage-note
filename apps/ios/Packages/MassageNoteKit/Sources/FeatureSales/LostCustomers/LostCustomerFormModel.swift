import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// The lost customer form (`记录跑客` / `修改跑客记录`, tech spec 9.7; web `lost-customers.tsx`): time (`HH:mm`), number
/// of customers (1–999, default 1), Walk-in and a note of up to 500 characters, and the writes with their error paths
/// (tech spec 7.6).
@MainActor
@Observable
final class LostCustomerFormModel: Identifiable {
    /// Which record the form writes.
    enum Mode: Equatable {
        /// A new record on the date.
        case create(BusinessDate)
        /// The record as last read; changes and the deletion send its `version`.
        case edit(LostCustomer)
    }

    /// What the user typed and chose, for `hasChanges`.
    private struct Entries: Equatable {
        var time: ClockTime
        var countText: String
        var isWalkIn: Bool
        var note: String
    }

    /// The note's longest text (web `maxLength={500}`, contract `max(500)`).
    static let noteLimit = 500
    /// The largest number of customers (contract `max(999)`).
    static let countRange = 1 ... 999

    let mode: Mode
    var time: ClockTime
    /// What the count field shows; digits only, at most three.
    private(set) var countText: String
    var isWalkIn: Bool
    private(set) var note: String
    private(set) var isWriting = false
    /// The last write's result is unknown; the form offers 重试 with the same body and key.
    private(set) var uncertainWrite: PendingWrite<LostCustomerWrite>?
    /// The in-place second step of 删除 (design doc 4.6) is open.
    var isConfirmingDelete = false
    /// 取消 was tapped with unsaved changes: the view asks whether to discard them.
    var isConfirmingDiscard = false
    /// 取消 was tapped while `uncertainWrite` is set: the view asks whether to leave without retrying it.
    var isConfirmingUnconfirmedClose = false

    /// The fields as the form opened.
    @ObservationIgnored private let openingEntries: Entries
    @ObservationIgnored private let storeID: String
    @ObservationIgnored private let toasts: ToastCenter
    @ObservationIgnored private let onSaved: @MainActor () async -> Void
    @ObservationIgnored private let onStale: @MainActor () async -> Void
    @ObservationIgnored private let onConflict: @MainActor () async -> Void
    @ObservationIgnored private let onClose: @MainActor () -> Void
    @ObservationIgnored private var key: IdempotencyKey
    @ObservationIgnored @Dependency(\.salesClient) private var salesClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    /// A new record starts at `now`, one customer, not Walk-in, no note; an edit starts from the record.
    /// `onSaved` closes the form and re-reads; `onStale` re-reads and keeps the form (unknown result); `onConflict`
    /// closes the form and re-reads (409, as the web does); `onClose` closes the form.
    init(
        storeID: String,
        mode: Mode,
        now: ClockTime,
        key: IdempotencyKey,
        toasts: ToastCenter,
        onSaved: @escaping @MainActor () async -> Void,
        onStale: @escaping @MainActor () async -> Void,
        onConflict: @escaping @MainActor () async -> Void,
        onClose: @escaping @MainActor () -> Void,
    ) {
        self.storeID = storeID
        self.mode = mode
        self.key = key
        self.toasts = toasts
        self.onSaved = onSaved
        self.onStale = onStale
        self.onConflict = onConflict
        self.onClose = onClose
        let entries = switch mode {
        case .create:
            Entries(time: now, countText: "1", isWalkIn: false, note: "")
        case let .edit(record):
            Entries(
                time: ClockTime(rawValue: record.occurredTime) ?? now,
                countText: String(record.customerCount),
                isWalkIn: record.isWalkIn,
                note: record.note,
            )
        }
        openingEntries = entries
        time = entries.time
        countText = entries.countText
        isWalkIn = entries.isWalkIn
        note = entries.note
    }

    // MARK: State for the view

    var isEditing: Bool {
        if case .edit = mode { return true }
        return false
    }

    var title: String {
        isEditing ? tr("修改跑客记录") : tr("记录跑客")
    }

    /// The number of customers, when the field holds a whole number from 1 to 999.
    var count: Int? {
        guard !countText.isEmpty, countText.allSatisfy(isDigit), let value = Int(countText),
              Self.countRange.contains(value)
        else { return nil }
        return value
    }

    /// Fields and buttons wait while a write runs or an unknown result waits for 重试.
    var isLocked: Bool {
        isWriting || uncertainWrite != nil
    }

    /// The fields differ from what the form opened with.
    var hasChanges: Bool {
        Entries(time: time, countText: countText, isWalkIn: isWalkIn, note: note) != openingEntries
    }

    /// Swiping the sheet down would skip a question of `requestClose()` or leave a write running.
    var blocksInteractiveDismiss: Bool {
        hasChanges || isLocked
    }

    /// 保存 is enabled (the web disables it for an invalid count).
    var canSave: Bool {
        count != nil && !isLocked
    }

    // MARK: Editing

    /// Typing in the count field: digits only, at most three.
    func setCountText(_ text: String) {
        countText = String(text.filter(isDigit).prefix(3))
    }

    /// The stepper beside the count field.
    func setCount(_ value: Int) {
        countText = String(min(max(value, Self.countRange.lowerBound), Self.countRange.upperBound))
    }

    func setNote(_ text: String) {
        note = text.limited(toUTF16: Self.noteLimit)
    }

    // MARK: Leaving

    /// 取消: closes at once when nothing was typed, asks first otherwise. With a write whose result is unknown it asks
    /// `结果未确认，仍要关闭？`: only this form can send that write again with its key, and the same customers entered anew
    /// would be recorded twice.
    func requestClose() {
        if uncertainWrite != nil {
            isConfirmingUnconfirmedClose = true
        } else if hasChanges {
            isConfirmingDiscard = true
        } else {
            onClose()
        }
    }

    /// 放弃修改 or 仍要关闭. A write whose result is unknown may have run, so the list is then read once more.
    func close() async {
        isConfirmingDiscard = false
        isConfirmingUnconfirmedClose = false
        onClose()
        if uncertainWrite != nil { await onStale() }
    }

    // MARK: Writes

    /// 保存: creates, or changes the record at its version. Every field is sent, as the web does.
    func save() async {
        guard canSave, let count else { return }
        let write: LostCustomerWrite = switch mode {
        case let .create(date):
            .create(CreateLostCustomerInput(
                businessDate: date,
                occurredTime: time.rawValue,
                note: note,
                customerCount: count,
                isWalkIn: isWalkIn,
            ))
        case let .edit(record):
            .update(id: record.id, UpdateLostCustomerInput(
                version: record.version,
                occurredTime: time.rawValue,
                note: note,
                customerCount: count,
                isWalkIn: isWalkIn,
            ))
        }
        await perform(write, key: key)
    }

    /// 删除, first step: the button turns into 确认删除.
    func beginDelete() {
        guard isEditing, !isLocked else { return }
        isConfirmingDelete = true
    }

    func cancelDelete() {
        isConfirmingDelete = false
    }

    /// 确认删除: deletes at the record's version.
    func confirmDelete() async {
        guard case let .edit(record) = mode, !isLocked else { return }
        await perform(.delete(id: record.id, DeleteLostCustomerInput(version: record.version)), key: key)
    }

    /// 重试 after an unknown result: the same body and key.
    func retry() async {
        guard let pending = uncertainWrite, !isWriting else { return }
        uncertainWrite = nil
        await perform(pending.write, key: pending.key)
    }

    private func perform(_ write: LostCustomerWrite, key: IdempotencyKey) async {
        isWriting = true
        let outcome = await WriteOutcome.perform { try await send(write, key: key) }
        isWriting = false
        switch outcome {
        case .succeeded:
            toasts.show(write.successMessage, style: .success)
            await onSaved()
        case .uncertain:
            uncertainWrite = PendingWrite(write: write, key: key)
            await onStale()
        case let .failed(error):
            self.key = IdempotencyKey(uuid: uuid())
            guard error.kind == .conflict else {
                toasts.show(error)
                return
            }
            // A changed record or a day closed meanwhile: the web closes the form and shows the list again.
            toasts.show(tr("记录或营业日状态已变化，请刷新后重新核对。"), style: .error)
            await onConflict()
        }
    }

    private func send(_ write: LostCustomerWrite, key: IdempotencyKey) async throws {
        switch write {
        case let .create(input):
            _ = try await salesClient.createLostCustomer(storeID, input, key)
        case let .update(id, input):
            try await salesClient.updateLostCustomer(storeID, id, input, key)
        case let .delete(id, input):
            try await salesClient.deleteLostCustomer(storeID, id, input, key)
        }
    }
}

/// `0`–`9` only, like the web's `/^\d+$/`.
private nonisolated func isDigit(_ character: Character) -> Bool {
    character.isASCII && character.isNumber
}
