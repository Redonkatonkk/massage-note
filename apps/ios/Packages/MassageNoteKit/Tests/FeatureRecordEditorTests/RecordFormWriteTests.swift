@testable import FeatureRecordEditor
import Foundation
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import MNTestSupport
import Testing

/// `RecordFormModel`'s writes against a fake server: endpoints, keys, toasts, `onFinish`, and the failure paths of
/// tech spec 7.6 and 9.6.
@MainActor
struct RecordFormWriteTests {
    /// `UUIDGenerator.incrementing`: the form's save key is the first UUID, its delete key the second.
    private let saveKey = IdempotencyKey.incrementing(0)
    private let deleteKey = IdempotencyKey.incrementing(1)

    private func patchNote(_ note: String, version: Int = 1) -> RecordWrite {
        var details = UpdateWorkRecordInput(version: version)
        details.note = note
        return .patch(recordID: SampleData.ID.record(4), details)
    }

    // MARK: Saving

    @Test func `saving a changed pending record patches it, toasts and finishes with the server's copy`() async {
        let harness = EditorHarness()
        harness.model.setNote("Neck")
        await harness.model.save()
        #expect(harness.writes == [SentRecordWrite(write: patchNote("Neck"), key: saveKey)])
        #expect(harness.toasts.current?.message == tr("记工修改已保存"))
        #expect(harness.toasts.current?.style == .success)
        #expect(harness.finished.savedRecord?.version == 2)
        #expect(harness.model.completedWrites == 1)
        #expect(!harness.model.isBusy)
    }

    @Test func `typing a payment saves details and payment in one write`() async {
        let harness = EditorHarness()
        harness.model.draft.cardService = 8000
        #expect(harness.model.statusText == tr("保存后：已结账"))
        await harness.model.save()
        guard case let .save(recordID, input)? = harness.writes.first?.write else {
            Issue.record("expected save, got \(harness.writes)")
            return
        }
        #expect(recordID == SampleData.ID.record(4))
        #expect(input.payment.cardServiceCents == 8000)
        #expect(harness.finished.savedRecord != nil)
    }

    @Test func `moving a noon record to eleven saves the morning start and recalculated end`() async throws {
        var record = SampleData.meiRecords[3]
        record.startAt = EditorSamples.instant(12, 0)
        record.endAt = EditorSamples.instant(13, 0)
        let harness = EditorHarness(record: record)
        let noon = harness.model.draft.start.time
        let eleven = try #require(StoreTime.changingWorkHour(of: noon, to: 11, relativeTo: noon))
        harness.model.changeStart(eleven)
        try harness.model.changeStart(#require(ClockTime(hour: eleven.hour, minute: 50)))
        await harness.model.save()

        guard case let .patch(_, details)? = harness.writes.first?.write else {
            Issue.record("expected patch, got \(harness.writes)")
            return
        }
        #expect(details.startAt == EditorSamples.instant(11, 50))
        #expect(details.endAt == .value(EditorSamples.instant(12, 50)))
    }

    @Test func `a form problem is shown and nothing is sent`() async {
        let harness = EditorHarness()
        harness.model.draft.cardTip = 500
        await harness.model.save()
        #expect(harness.writes.isEmpty)
        #expect(harness.toasts.current?.message == tr("现金、刷卡和礼物卡大费至少填写一项；免费服务请填写 0"))
        #expect(harness.toasts.current?.style == .error)
        #expect(harness.finished.outcomes.isEmpty)
    }

    @Test func `a new record is created and toasted 记工已保存`() async {
        let harness = EditorHarness(record: .blank(
            seed: NewRecordSeed(employeeMembershipID: SampleData.ID.mei, businessDate: SampleData.businessDate),
            startAt: EditorSamples.now,
            store: EditorSamples.store(),
        ), isNew: true, initialServiceItemID: EditorSamples.combo.id)
        #expect(harness.model.draft.serviceChoice == .catalog(EditorSamples.combo.id))
        await harness.model.save()
        guard case let .createDetailed(input)? = harness.writes.first?.write else {
            Issue.record("expected createDetailed, got \(harness.writes)")
            return
        }
        #expect(input.create.serviceItemId == EditorSamples.combo.id)
        #expect(input.details.version == 1)
        #expect(harness.toasts.current?.message == tr("记工已保存"))
    }

    @Test func `a new placeholder sends only its time and is toasted 占位已保存`() async {
        let blank = WorkRecord.blank(
            seed: NewRecordSeed(employeeMembershipID: SampleData.ID.grace, businessDate: SampleData.businessDate, mode: .placeholder),
            startAt: EditorSamples.instant(19, 0),
            store: EditorSamples.store(),
        )
        let harness = EditorHarness(record: blank, isNew: true, kind: .newPlaceholder)
        harness.model.changeStart(EditorSamples.clock(19, 30))
        await harness.model.save()
        #expect(harness.writes == [SentRecordWrite(
            write: .createPlaceholder(CreateWorkRecordInput(
                employeeMembershipId: SampleData.ID.grace,
                startAt: EditorSamples.instant(19, 30),
                isPlaceholder: true,
            )),
            key: saveKey,
        )])
        #expect(harness.toasts.current?.message == tr("占位已保存"))
    }

    // MARK: Uncertain and failed writes

    @Test func `an uncertain save locks the form and is retried unchanged with the same key`() async {
        let harness = EditorHarness()
        harness.server.writeFailures = [.networkDown]
        harness.model.setNote("Neck")
        await harness.model.save()
        #expect(harness.model.uncertainWrite == patchNote("Neck"))
        #expect(!harness.model.canEdit)
        #expect(harness.finished.outcomes.isEmpty)

        harness.model.setNote("Changed meanwhile")
        await harness.model.save()
        #expect(harness.writes.count == 1)

        await harness.model.retryUncertainWrite()
        #expect(harness.writes == [
            SentRecordWrite(write: patchNote("Neck"), key: saveKey),
            SentRecordWrite(write: patchNote("Neck"), key: saveKey),
        ])
        #expect(harness.model.uncertainWrite == nil)
        #expect(harness.finished.savedRecord != nil)
    }

    @Test func `a refused save keeps the form, shows the server's message and takes a new key`() async {
        let harness = EditorHarness()
        harness.server.writeFailures = [.refused("VALIDATION_FAILED", message: "Note is too long")]
        harness.model.setNote("Neck")
        await harness.model.save()
        #expect(harness.toasts.current?.message == "Note is too long")
        #expect(harness.model.draft.note == "Neck")
        #expect(harness.finished.outcomes.isEmpty)

        await harness.model.save()
        #expect(harness.writes.map(\.key) == [saveKey, .incrementing(2)])
    }

    @Test func `a version conflict refills the form from the server's copy and sends nothing more`() async throws {
        let harness = EditorHarness()
        let latest = try LatestCopy.versionConflict()
        harness.server.writeFailures = [.conflict("WORK_RECORD_VERSION_CONFLICT", latest: latest)]
        harness.model.setNote("Neck")
        await harness.model.save()
        let copy = try MNJSON.decoder.decode(WorkRecord.self, from: latest)
        #expect(harness.toasts.current?.message == tr("这笔记工已被其他设备修改"))
        #expect(harness.model.record == copy)
        #expect(harness.model.draft.note == copy.note)
        #expect(!harness.model.hasChanges)
        #expect(harness.writes.count == 1)
        #expect(harness.server.reads.isEmpty)
        #expect(harness.finished.outcomes.isEmpty)
    }

    @Test func `a version conflict without the latest copy reads the record again`() async {
        var newer = EditorSamples.pendingBody
        newer.version = 3
        newer.note = "Saved elsewhere"
        let harness = EditorHarness()
        harness.server.writeFailures = [.conflict("WORK_RECORD_VERSION_CONFLICT")]
        harness.server.stored = .success(newer)
        harness.model.setNote("Neck")
        await harness.model.save()
        #expect(harness.server.reads == [SampleData.ID.record(4)])
        #expect(harness.model.record.version == 3)
        #expect(harness.model.draft.note == "Saved elsewhere")
    }

    // MARK: A conflict copy that is now a coworker's (tech spec 9.4)

    /// Mei, an employee, changes her record's note; the save answers a version conflict.
    private func saveAsEmployee(conflictingWith latest: Data?, stored: WorkRecord? = nil) async -> EditorHarness {
        let harness = EditorHarness(store: EditorSamples.store(role: .employee))
        harness.server.writeFailures = [.conflict("WORK_RECORD_VERSION_CONFLICT", latest: latest)]
        if let stored { harness.server.stored = .success(stored) }
        harness.model.setNote("Neck")
        await harness.model.save()
        return harness
    }

    @Test func `an employee's form closes instead of showing a copy that now belongs to a coworker`() async throws {
        let harness = try await saveAsEmployee(conflictingWith: LatestCopy.versionConflict(movedTo: SampleData.ID.anna))
        #expect(harness.model.record == EditorSamples.pendingBody)
        #expect(harness.model.draft.employeeID == SampleData.ID.mei)
        #expect(harness.toasts.current?.message == tr("这笔记工已被其他设备修改"))
        #expect(harness.finished.outcomes.count == 1)
        #expect(harness.finished.isUnresolved)
    }

    @Test func `a coworker's record read after a conflict without a copy is not shown to an employee either`() async {
        var moved = EditorSamples.pendingBody
        moved.version = 2
        moved.employeeMembershipId = SampleData.ID.anna
        let harness = await saveAsEmployee(conflictingWith: nil, stored: moved)
        #expect(harness.server.reads == [SampleData.ID.record(4)])
        #expect(harness.model.record == EditorSamples.pendingBody)
        #expect(harness.finished.isUnresolved)
    }

    @Test func `a copy that is still the employee's own refills the form, and a manager's always does`() async throws {
        let own = try await saveAsEmployee(conflictingWith: LatestCopy.versionConflict())
        #expect(own.model.record.version == 2)
        #expect(!own.model.hasChanges)
        #expect(own.finished.outcomes.isEmpty)

        let manager = EditorHarness(store: EditorSamples.store(role: .manager))
        manager.server.writeFailures = try [
            .conflict("WORK_RECORD_VERSION_CONFLICT", latest: LatestCopy.versionConflict(movedTo: SampleData.ID.anna)),
        ]
        manager.model.setNote("Neck")
        await manager.model.save()
        #expect(manager.model.record.employeeMembershipId == SampleData.ID.anna)
        #expect(manager.finished.outcomes.isEmpty)
    }

    // MARK: The day was closed meanwhile

    /// A changed note whose save the server refused because the day is closed.
    private func refusedByClosedDay() async throws -> EditorHarness {
        let harness = EditorHarness()
        harness.server.writeFailures = try [.conflict("BUSINESS_DAY_CLOSED", latest: LatestCopy.closedDay("2026-12-18"))]
        harness.model.setNote("Neck")
        await harness.model.save()
        return harness
    }

    @Test func `a closed day turns the form read-only on the day the server names`() async throws {
        let harness = try await refusedByClosedDay()
        #expect(harness.model.readOnlyReason == .dayClosed(SampleData.businessDate))
        #expect(!harness.model.canSave)
        #expect(!harness.model.canDelete)
        #expect(harness.toasts.current?.style == .error)
        #expect(harness.model.canRequestCancelClosing)
        #expect(harness.model.draft.note == "Neck")
        #expect(harness.model.blocksInteractiveDismiss)
    }

    @Test func `the 取消日结后修改 button asks before dropping what a refused save left, then hands the day over`() async throws {
        let harness = try await refusedByClosedDay()
        harness.model.requestCancelClosing()
        #expect(harness.model.isConfirmingDiscard)
        #expect(harness.finished.outcomes.isEmpty)
        harness.model.discardChanges()
        #expect(harness.finished.cancelClosingDate == SampleData.businessDate)
        #expect(!harness.model.isConfirmingDiscard)
    }

    @Test func `the 关闭 button asks on a form a closed day locked, whatever was tapped before`() async throws {
        let harness = try await refusedByClosedDay()
        // 取消日结后修改, then 继续编辑: the question of 关闭 is its own.
        harness.model.requestCancelClosing()
        harness.model.isConfirmingDiscard = false
        harness.model.requestClose()
        #expect(harness.model.isConfirmingDiscard)
        #expect(harness.finished.outcomes.isEmpty)
        harness.model.discardChanges()
        #expect(harness.finished.closedWithoutChange)
    }

    @Test func `a closed day's form without changes leaves at once`() {
        let closing = EditorHarness(isDayClosed: true)
        closing.model.requestCancelClosing()
        #expect(closing.finished.cancelClosingDate == SampleData.businessDate)

        let leaving = EditorHarness(isDayClosed: true)
        leaving.model.requestClose()
        #expect(leaving.finished.closedWithoutChange)
    }

    // MARK: Delete

    @Test func `delete asks for a second tap, then deletes at the record's version`() async {
        let harness = EditorHarness(record: EditorSamples.paidCombo)
        #expect(harness.model.deleteTitle == tr("删除记录"))
        await harness.model.tapDelete()
        #expect(harness.model.isDeleteArmed)
        #expect(harness.model.deleteTitle == tr("确认删除"))
        #expect(harness.writes.isEmpty)
        await harness.model.tapDelete()
        #expect(harness.writes == [SentRecordWrite(
            write: .delete(recordID: SampleData.ID.record(1), DeleteWorkRecordInput(version: 2)),
            key: deleteKey,
        )])
        #expect(harness.finished.deletedRecord?.id == SampleData.ID.record(1))
        #expect(harness.toasts.current == nil)
    }

    @Test func `an armed delete falls back after 3 seconds`() async {
        let harness = EditorHarness()
        await harness.model.tapDelete()
        #expect(await settle { harness.clock.waiting == 1 })
        #expect(harness.clock.requested == [.seconds(3)])
        #expect(harness.model.isDeleteArmed)
        harness.clock.fireAll()
        #expect(await settle { !harness.model.isDeleteArmed })
        await harness.model.tapDelete()
        #expect(harness.writes.isEmpty)
        #expect(harness.model.isDeleteArmed)
    }

    @Test func `a saved placeholder can only be deleted`() async {
        let harness = EditorHarness(record: EditorSamples.placeholder)
        #expect(harness.model.kind == .placeholder)
        #expect(!harness.model.canEdit)
        #expect(!harness.model.canSave)
        #expect(harness.model.canDelete)
        #expect(harness.model.deleteTitle == tr("删除占位"))
        await harness.model.save()
        #expect(harness.writes.isEmpty)
        await harness.model.tapDelete()
        await harness.model.tapDelete()
        #expect(harness.finished.deletedRecord?.status == .placeholder)
    }

    // MARK: Leaving

    @Test func `the 关闭 button leaves at once without changes and asks first with them`() {
        let untouched = EditorHarness()
        untouched.model.requestClose()
        #expect(untouched.finished.closedWithoutChange)

        let edited = EditorHarness()
        edited.model.setNote("Neck")
        edited.model.requestClose()
        #expect(edited.model.isConfirmingDiscard)
        #expect(edited.finished.outcomes.isEmpty)
        edited.model.discardChanges()
        #expect(edited.finished.closedWithoutChange)
        #expect(!edited.model.isConfirmingDiscard)
    }

    /// The form is locked (`canEdit` is false) while a result is unknown; 关闭 still asks, because leaving drops the
    /// same-key retry and the save may never have arrived.
    @Test func `closing after an unconfirmed save asks first, and 重试 there still uses the same key`() async {
        let harness = EditorHarness()
        harness.server.writeFailures = [.networkDown]
        harness.model.setNote("Neck")
        await harness.model.save()
        #expect(harness.model.blocksInteractiveDismiss)

        harness.model.requestClose()
        #expect(harness.model.isConfirmingUnconfirmedClose)
        #expect(!harness.model.isConfirmingDiscard)
        #expect(harness.finished.outcomes.isEmpty)

        await harness.model.retryUncertainWrite()
        #expect(harness.writes == [
            SentRecordWrite(write: patchNote("Neck"), key: saveKey),
            SentRecordWrite(write: patchNote("Neck"), key: saveKey),
        ])
        #expect(harness.finished.savedRecord != nil)
    }

    @Test func `closing after an unconfirmed delete asks first, and the cover cannot be swiped away`() async {
        let harness = EditorHarness()
        harness.server.writeFailures = [.networkDown]
        await harness.model.tapDelete()
        await harness.model.tapDelete()
        #expect(harness.model.uncertainWrite?.isDelete == true)
        #expect(!harness.model.hasChanges)
        #expect(harness.model.blocksInteractiveDismiss)

        harness.model.requestClose()
        #expect(harness.model.isConfirmingUnconfirmedClose)
        #expect(harness.finished.outcomes.isEmpty)

        // The delete may have run, so the caller is told to read again.
        harness.model.close()
        #expect(harness.finished.isUnresolved)
        #expect(!harness.model.isConfirmingUnconfirmedClose)
    }
}
