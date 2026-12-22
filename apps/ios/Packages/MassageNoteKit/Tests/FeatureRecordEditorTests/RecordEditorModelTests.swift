import Dependencies
@testable import FeatureRecordEditor
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import MNTestSupport
import Testing

/// `RecordEditorModel` (routes to forms) and `RecordDeletion.undo`.
@MainActor
struct RecordEditorModelTests {
    private func editor(_ route: RecordRoute, server: FakeRecordServer = FakeRecordServer(), finished: FinishLog = FinishLog())
        -> RecordEditorModel {
        withDependencies {
            $0.uuid = .incrementing
            $0.date = .constant(EditorSamples.now)
            $0.workRecordClient = .recording(server)
        } operation: {
            RecordEditorModel(route: route, store: EditorSamples.store(), toasts: ToastCenter(), finish: { finished.record($0) })
        }
    }

    private func seed(
        time: ClockTime? = nil,
        service: String? = nil,
        option: String? = nil,
        customer: WorkRecordCustomerType? = nil,
        mode: QuickRecordMode = .normal,
    ) -> NewRecordSeed {
        NewRecordSeed(
            employeeMembershipID: SampleData.ID.anna,
            businessDate: SampleData.businessDate,
            startTime: time,
            serviceItemID: service,
            priceOptionID: option,
            customerType: customer,
            mode: mode,
        )
    }

    // MARK: Routes

    @Test func `a record on screen opens at once, with the route's focus and closed day`() {
        let model = editor(.existing(EditorSamples.paidCombo, isDayClosed: true, focus: .cardServiceFee))
        let form = model.form.value
        #expect(form?.record == EditorSamples.paidCombo)
        #expect(form?.initialFocus == .cardServiceFee)
        #expect(form?.readOnlyReason == .dayClosed(SampleData.businessDate))
    }

    @Test func `a record known by id is read first`() async {
        let server = FakeRecordServer(stored: EditorSamples.paidCombo)
        let model = editor(.recordID(SampleData.ID.record(1), businessDate: SampleData.businessDate, isDayClosed: false), server: server)
        #expect(model.form.value == nil)
        await model.load()
        #expect(server.reads == [SampleData.ID.record(1)])
        #expect(model.form.value?.record == EditorSamples.paidCombo)
        #expect(model.form.value?.isNew == false)
    }

    @Test func `a failed read shows the error and can be retried`() async {
        let server = FakeRecordServer()
        server.stored = .failure(.networkDown)
        let model = editor(.recordID(SampleData.ID.record(4), businessDate: SampleData.businessDate, isDayClosed: false), server: server)
        await model.load()
        #expect(model.form.error == .networkDown)
        server.stored = .success(EditorSamples.pendingBody)
        await model.load()
        #expect(model.form.value?.record == EditorSamples.pendingBody)
    }

    /// The page's `.task` and 重试 can run again when the form's own pages are closed.
    @Test func `a form on screen is not loaded again over what was typed`() async throws {
        let server = FakeRecordServer(stored: EditorSamples.pendingBody)
        let model = editor(.recordID(SampleData.ID.record(4), businessDate: SampleData.businessDate, isDayClosed: false), server: server)
        await model.load()
        let form = try #require(model.form.value)
        form.setNote("typed")

        await model.load()

        #expect(model.form.value === form)
        #expect(model.form.value?.draft.note == "typed")
        #expect(server.reads.count == 1)
    }

    @Test func `closing while the record loads finishes without an outcome`() {
        let finished = FinishLog()
        let model = editor(
            .recordID(SampleData.ID.record(4), businessDate: SampleData.businessDate, isDayClosed: false),
            finished: finished,
        )
        model.close()
        #expect(finished.closedWithoutChange)
    }

    // MARK: New records

    @Test func `a new record starts from the seed's time, service and option`() throws {
        let option = EditorSamples.body.priceOptions[1]
        let form = try #require(editor(.new(seed(
            time: EditorSamples.clock(19, 45),
            service: EditorSamples.body.id,
            option: option.id,
            customer: .new,
        ))).form.value)
        #expect(form.isNew)
        #expect(form.kind == .detailed)
        #expect(form.title == tr("详细记工") + " · Anna Chen")
        #expect(form.draft.employeeID == SampleData.ID.anna)
        #expect(form.draft.start == EditorSamples.local(19, 45))
        #expect(form.draft.end == EditorSamples.local(21, 15))
        #expect(form.draft.serviceChoice == .catalog(EditorSamples.body.id))
        #expect(form.draft.priceChoice == option.id)
        #expect(form.draft.serviceAmount == 12000)
        #expect(form.draft.customerType == .new)
        #expect(!form.hasChanges)
        #expect(!form.canDelete)
        #expect(form.canSave)
    }

    @Test func `a new record without a time starts at the store's current time`() throws {
        let form = try #require(editor(.new(seed())).form.value)
        #expect(form.draft.start == EditorSamples.local(18, 15))
        #expect(form.draft.serviceChoice == .unassigned)
        #expect(form.draft.serviceDuration == "60")
    }

    @Test func `the seed's mode sets the flags or makes a placeholder`() throws {
        let highlighted = try #require(editor(.new(seed(mode: .highlighted))).form.value)
        #expect(highlighted.draft.isHighlighted)
        #expect(!highlighted.isDispatchExcluded)

        let excluded = try #require(editor(.new(seed(mode: .dispatchExcluded))).form.value)
        #expect(excluded.isDispatchExcluded)
        #expect(!excluded.draft.isHighlighted)

        let placeholder = try #require(editor(.new(seed(time: EditorSamples.clock(19, 0), mode: .placeholder))).form.value)
        #expect(placeholder.kind == .newPlaceholder)
        #expect(placeholder.title == tr("占位") + " · Anna Chen")
        #expect(placeholder.canSave)
    }

    // MARK: Undo delete

    @Test func `the deletion toast names a placeholder or a record, as the web`() throws {
        var deleted = try Fixture.decode(WorkRecord.self, "work-record-deleted")
        #expect(RecordDeletion.deletedMessage(deleted) == tr("记工已删除"))
        deleted.status = .placeholder
        #expect(RecordDeletion.deletedMessage(deleted) == tr("占位已删除"))
    }

    @Test func `undo restores the deleted record at its version with the deletion's key`() async throws {
        let deleted = try Fixture.decode(WorkRecord.self, "work-record-deleted")
        let sent = LockIsolated<[(String, RestoreWorkRecordInput, IdempotencyKey)]>([])
        let restored = EditorSamples.pendingBody
        let outcome = await withDependencies {
            $0.uuid = .incrementing
            $0.workRecordClient.undoDelete = { storeID, id, input, key in
                sent.withValue { $0.append((id, input, key)) }
                #expect(storeID == SampleData.ID.store)
                return restored
            }
        } operation: {
            await RecordDeletion.undo(storeID: SampleData.ID.store, deleted: deleted)
        }
        #expect(outcome.value == restored)
        #expect(sent.value.count == 1)
        #expect(sent.value.first?.0 == SampleData.ID.record(4))
        #expect(sent.value.first?.1 == RestoreWorkRecordInput(version: 2))
        #expect(sent.value.first?.2 == RecordDeletion.undoKey(storeID: SampleData.ID.store, deleted: deleted))
    }

    /// Tech spec 7.6: a retry uses the same key. With a new key, a restore that went through would be refused (the
    /// record is no longer deleted) and read 已超过可撤销时间 while the record is back.
    @Test func `retrying an unknown undo sends the same key, so a restore that went through is replayed`() async throws {
        let deleted = try Fixture.decode(WorkRecord.self, "work-record-deleted")
        let keys = LockIsolated<[IdempotencyKey]>([])
        let restored = EditorSamples.pendingBody
        let (first, retry) = await withDependencies {
            $0.uuid = .incrementing
            $0.workRecordClient.undoDelete = { _, _, _, key in
                let count = keys.withValue { sent in
                    sent.append(key)
                    return sent.count
                }
                if count == 1 { throw AppError.networkDown }
                return restored
            }
        } operation: {
            let first = await RecordDeletion.undo(storeID: SampleData.ID.store, deleted: deleted)
            let retry = await RecordDeletion.undo(storeID: SampleData.ID.store, deleted: deleted)
            return (first, retry)
        }
        guard case .uncertain = first else {
            Issue.record("expected uncertain, got \(first)")
            return
        }
        #expect(retry.value == restored)
        #expect(keys.value.count == 2)
        #expect(keys.value.first == keys.value.last)
    }

    @Test func `each deletion has its own undo key, in the server's key format`() throws {
        let deleted = try Fixture.decode(WorkRecord.self, "work-record-deleted")
        var deletedAgain = deleted
        deletedAgain.version += 2
        let key = RecordDeletion.undoKey(storeID: SampleData.ID.store, deleted: deleted)
        #expect(key == RecordDeletion.undoKey(storeID: SampleData.ID.store, deleted: deleted))
        #expect(key != RecordDeletion.undoKey(storeID: SampleData.ID.store, deleted: deletedAgain))
        #expect(key != RecordDeletion.undoKey(storeID: "another-store", deleted: deleted))
        #expect(UUID(uuidString: key.rawValue) != nil)
        #expect(key.rawValue == key.rawValue.lowercased())
        #expect(key.rawValue.wholeMatch(of: /[A-Za-z0-9._:-]{16,128}/) != nil)
    }

    @Test func `undo past its time reads 已超过可撤销时间`() async throws {
        let deleted = try Fixture.decode(WorkRecord.self, "work-record-deleted")
        let outcome = await withDependencies {
            $0.uuid = .incrementing
            $0.workRecordClient.undoDelete = { _, _, _, _ in
                throw AppError(kind: .forbidden, code: "WORK_RECORD_DELETE_UNDO_UNAVAILABLE", message: "Undo unavailable")
            }
        } operation: {
            await RecordDeletion.undo(storeID: SampleData.ID.store, deleted: deleted)
        }
        guard case let .failed(error) = outcome else {
            Issue.record("expected failed, got \(outcome)")
            return
        }
        #expect(error.message == tr("已超过可撤销时间"))
        #expect(error.displayMessage == tr("已超过可撤销时间"))
    }

    @Test func `an undo whose result is unknown stays uncertain`() async throws {
        let deleted = try Fixture.decode(WorkRecord.self, "work-record-deleted")
        let outcome = await withDependencies {
            $0.uuid = .incrementing
            $0.workRecordClient.undoDelete = { _, _, _, _ in throw AppError.networkDown }
        } operation: {
            await RecordDeletion.undo(storeID: SampleData.ID.store, deleted: deleted)
        }
        guard case .uncertain = outcome else {
            Issue.record("expected uncertain, got \(outcome)")
            return
        }
    }
}
