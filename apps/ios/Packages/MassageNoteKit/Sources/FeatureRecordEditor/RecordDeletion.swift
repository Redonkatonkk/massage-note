import CryptoKit
import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNStrings

/// Undo of a delete (tech spec 9.6), for the caller's 撤销 button after `RecordEditorOutcome.deleted`.
public enum RecordDeletion {
    /// The toast after a delete, worded as the web's `work-record-feedback.tsx`: `占位已删除` for a placeholder,
    /// otherwise `记工已删除`. Callers show it with `toasts.showUndo(_:)` and undo with `undo(storeID:deleted:)`.
    public static func deletedMessage(_ record: WorkRecord) -> String {
        record.status == .placeholder ? tr("占位已删除") : tr("记工已删除")
    }

    /// Restores `deleted` with `POST …/work-records/:id/restore`, `{ version: deleted.version, undoDelete: true }`.
    /// Every call about the same deletion sends the same idempotency key (`undoKey(storeID:deleted:)`), so an
    /// `.uncertain` result is retried by calling again (tech spec 7.6): when the first restore went through, the
    /// server replays its answer instead of refusing the restored record.
    ///
    /// Only the member who deleted the record may undo it, and only within 15 seconds. Otherwise the server answers
    /// 403 `WORK_RECORD_DELETE_UNDO_UNAVAILABLE`; this returns it as `.failed` with the message `已超过可撤销时间`,
    /// so callers show every failure the same way, with `ToastCenter.show(_:)`.
    public static func undo(storeID: String, deleted: WorkRecord) async -> WriteOutcome<WorkRecord> {
        @Dependency(\.workRecordClient) var workRecordClient
        let key = undoKey(storeID: storeID, deleted: deleted)
        let input = RestoreWorkRecordInput(version: deleted.version)
        let outcome = await WriteOutcome.perform {
            try await workRecordClient.undoDelete(storeID, deleted.id, input, key)
        }
        if case var .failed(error) = outcome, error.code == RecordErrorCode.undoUnavailable {
            error.message = tr("已超过可撤销时间")
            return .failed(error)
        }
        return outcome
    }

    /// The key of the restore that undoes one deletion: a UUID made from the store, the record and the version the
    /// delete answered with. A deletion has one version (a restore and the next delete each raise it), so the key
    /// names that one undo; the server keeps receipts only for completed writes, so a refused undo leaves nothing
    /// behind. `undo(storeID:deleted:)` has no key parameter (FeatureBoard and FeatureClosing call it as it is), so
    /// the key comes from the deletion instead of being made once per 撤销 tap.
    static func undoKey(storeID: String, deleted: WorkRecord) -> IdempotencyKey {
        let name = "work-record-undo-delete:\(storeID):\(deleted.id):\(deleted.version)"
        var bytes = Array(SHA256.hash(data: Data(name.utf8)).prefix(16))
        bytes[6] = (bytes[6] & 0x0F) | 0x80 // RFC 9562 version 8 (custom)
        bytes[8] = (bytes[8] & 0x3F) | 0x80 // RFC 9562 variant
        return IdempotencyKey(uuid: NSUUID(uuidBytes: bytes) as UUID)
    }
}
