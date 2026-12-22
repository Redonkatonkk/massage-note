import Foundation
import MNAPI
import MNCore
import MNModels
import MNStrings

// Save, delete and their failures (tech spec 7.6 and 9.6; apps/web/app/record-editor.tsx:563-737).

extension RecordFormModel {
    var saveContext: RecordSaveContext {
        RecordSaveContext(
            baseline: baseline,
            isNew: isNew,
            selectedOption: selectedOption,
            canManage: store.canManage,
            timeZone: store.timeZone,
        )
    }

    /// The save button: checks the form, picks the endpoint and sends. A form problem is shown as a toast and
    /// nothing is sent.
    func save() async {
        guard canSave, !isBusy, uncertainWrite == nil else { return }
        let write: RecordWrite
        do throws(RecordFormError) {
            write = if kind == .newPlaceholder {
                try planPlaceholderCreate(employeeID: draft.employeeID, start: draft.start, timeZone: store.timeZone)
            } else {
                try planRecordSave(draft, context: saveContext)
            }
        } catch {
            toasts.show(error.message, style: .error)
            return
        }
        await run(write)
    }

    /// Sends the unresolved write again, unchanged and with the same key, so the server runs it at most once.
    func retryUncertainWrite() async {
        guard let write = uncertainWrite, !isBusy else { return }
        await run(write)
    }

    // MARK: - Delete

    /// 删除记录: the first tap turns the button into 确认删除 for 3 seconds; a second tap within them deletes.
    func tapDelete() async {
        guard canDelete, !isBusy, uncertainWrite == nil else { return }
        guard isDeleteArmed else {
            armDelete()
            return
        }
        disarmDelete()
        await run(.delete(recordID: record.id, DeleteWorkRecordInput(version: record.version)))
    }

    func armDelete() {
        disarmTask?.cancel()
        isDeleteArmed = true
        let clock = clock
        disarmTask = Task { [weak self] in
            try? await clock.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            self?.isDeleteArmed = false
        }
    }

    func disarmDelete() {
        disarmTask?.cancel()
        disarmTask = nil
        isDeleteArmed = false
    }

    // MARK: - Leaving

    /// 关闭: leaves at once when nothing was changed; otherwise asks first, because the App keeps no draft (the web
    /// restores one from local storage). That includes a form a closed day turned read-only: what was typed is still
    /// on screen and nowhere else. With a write whose result is unknown it asks `结果未确认，仍要关闭？` (`重试` /
    /// `仍要关闭` / `取消`): leaving drops the same-key retry, and the save may be lost.
    func requestClose() {
        if uncertainWrite != nil {
            isConfirmingUnconfirmedClose = true
        } else if hasChanges {
            closedDayToCancel = nil
            isConfirmingDiscard = true
        } else {
            close()
        }
    }

    /// 放弃修改: goes on with the button that asked, 关闭 or 取消日结后修改.
    func discardChanges() {
        guard let date = closedDayToCancel else {
            close()
            return
        }
        isConfirmingDiscard = false
        finish(.cancelClosingRequested(date))
    }

    /// Leaves without saving. A write whose result is unknown may have run, so the caller is told to read again.
    func close() {
        isConfirmingDiscard = false
        isConfirmingUnconfirmedClose = false
        disarmDelete()
        finish(uncertainWrite == nil ? nil : .unresolved)
    }

    /// 取消日结后修改: hands the closed day to the caller, which opens the closing page. The editor closes for it, so a
    /// form that a refused save left with changes asks before dropping them, as 关闭 does.
    func requestCancelClosing() {
        guard canRequestCancelClosing, case let .dayClosed(date) = readOnlyReason else { return }
        if hasChanges {
            closedDayToCancel = date
            isConfirmingDiscard = true
        } else {
            finish(.cancelClosingRequested(date))
        }
    }

    // MARK: - Sending

    private func run(_ write: RecordWrite) async {
        isBusy = true
        defer { isBusy = false }
        let key = write.isDelete ? deleteKey : saveKey
        let outcome = await WriteOutcome.perform { [workRecordClient, store] in
            try await sendRecordWrite(write, client: workRecordClient, storeID: store.storeID, key: key)
        }
        switch outcome {
        case let .succeeded(saved):
            uncertainWrite = nil
            succeed(write, saved: saved)
        case .uncertain:
            uncertainWrite = write
        case let .failed(error):
            uncertainWrite = nil
            if write.isDelete {
                deleteKey = IdempotencyKey(uuid: uuid())
            } else {
                saveKey = IdempotencyKey(uuid: uuid())
            }
            await fail(error)
        }
    }

    private func succeed(_ write: RecordWrite, saved: WorkRecord) {
        completedWrites += 1
        switch write {
        case .delete:
            // The caller shows 记工已删除 / 占位已删除 with 撤销 (`RecordDeletion.undo`).
            finish(.deleted(saved))
        case .createPlaceholder:
            toasts.show(tr("占位已保存"), style: .success)
            finish(.saved(saved))
        case .createDetailed:
            toasts.show(tr("记工已保存"), style: .success)
            finish(.saved(saved))
        case .save, .patch:
            toasts.show(tr("记工修改已保存"), style: .success)
            finish(.saved(saved))
        }
    }

    /// A refused write keeps the form, except: a version conflict refills it from the server's copy (never merged or
    /// resent), or closes it when that copy is not the viewer's to see; a closed day makes it read-only.
    private func fail(_ error: AppError) async {
        switch error.code {
        case RecordErrorCode.versionConflict where !isNew:
            toasts.show(tr("这笔记工已被其他设备修改"), style: .error)
            guard let latest = await latestCopy(after: error) else { return }
            if mayShow(latest) {
                refill(with: latest)
            } else {
                finish(.unresolved)
            }
        case RecordErrorCode.businessDayClosed:
            blockedBusinessDate = Self.closedBusinessDate(error) ?? record.businessDate
            disarmDelete()
            toasts.show(error)
        default:
            toasts.show(error)
        }
    }

    /// The server's copy after a version conflict: the one in the 409, else a new read.
    private func latestCopy(after error: AppError) async -> WorkRecord? {
        if let copy = Self.latestRecord(error) { return copy }
        return try? await workRecordClient.get(store.storeID, record.id)
    }

    /// An employee sees only their own records (tech spec 9.4). The server checks the day, not the owner, before it
    /// sends its copy, so a record an owner or manager moved to a coworker meanwhile would arrive with the coworker's
    /// name, payments and wage.
    private func mayShow(_ latest: WorkRecord) -> Bool {
        store.canManage || latest.employeeMembershipId == store.membershipID
    }

    /// The server's latest record in a 409 (`latestResource`).
    static func latestRecord(_ error: AppError) -> WorkRecord? {
        guard let data = error.latestResourceData else { return nil }
        return try? MNJSON.decoder.decode(WorkRecord.self, from: data)
    }

    /// The closed day of a `BUSINESS_DAY_CLOSED` refusal (web `closedRecordBusinessDate`).
    static func closedBusinessDate(_ error: AppError) -> BusinessDate? {
        struct ClosedDay: Decodable {
            let businessDate: BusinessDate
        }

        guard let data = error.latestResourceData else { return nil }
        return try? MNJSON.decoder.decode(ClosedDay.self, from: data).businessDate
    }
}

/// Server error codes the editor handles itself.
enum RecordErrorCode {
    static let versionConflict = "WORK_RECORD_VERSION_CONFLICT"
    static let businessDayClosed = "BUSINESS_DAY_CLOSED"
    static let undoUnavailable = "WORK_RECORD_DELETE_UNDO_UNAVAILABLE"
}

/// Sends one write. Outside the model so the closure `WriteOutcome.perform` runs captures no model state.
func sendRecordWrite(_ write: RecordWrite, client: WorkRecordClient, storeID: String, key: IdempotencyKey) async throws -> WorkRecord {
    switch write {
    case let .createDetailed(input): try await client.createDetailed(storeID, input, key)
    case let .createPlaceholder(input): try await client.createQuick(storeID, input, key)
    case let .save(recordID, input): try await client.save(storeID, recordID, input, key)
    case let .patch(recordID, input): try await client.patch(storeID, recordID, input, key)
    case let .delete(recordID, input): try await client.delete(storeID, recordID, input, key)
    }
}
