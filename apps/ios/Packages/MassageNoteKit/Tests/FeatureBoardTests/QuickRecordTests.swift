import Dependencies
@testable import FeatureBoard
import FeatureRecordEditor
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import MNTestSupport
import Testing

/// 记一笔 (tech spec 9.5): the request bodies of the four modes, and the background write of
/// apps/web/lib/work-record-saves.test.ts as far as the board page owns it (parallel writes, retry of an uncertain
/// write with the same body and key, the refused draft coming back, the saved record shown before the re-read,
/// writes kept when the date changes). The web's flight animation cases have no counterpart.
@MainActor
struct QuickRecordTests {
    private static let zone = TimeZone(identifier: SampleData.timezone) ?? .gmt
    private static let fivePM = ClockTime(hour: 17, minute: 0) ?? StoreTime.now(in: .gmt)

    private func sheet(
        mode: QuickRecordMode,
        customer: WorkRecordCustomerType? = nil,
        date: BusinessDate = SampleData.businessDate,
        time: ClockTime = fivePM,
    ) -> QuickRecordModel {
        let model = QuickRecordModel(
            employeeMembershipID: SampleData.ID.mei,
            employeeName: "Mei Lin",
            businessDate: date,
            timeZone: Self.zone,
            catalog: SampleData.catalog,
            startTime: time,
            key: IdempotencyKey(uuid: UUID(0)),
        )
        model.mode = mode
        model.customerType = customer
        return model
    }

    private func body(_ model: QuickRecordModel, _ option: ServicePriceOption?) throws -> NSDictionary {
        let data = try MNJSON.encoder.encode(model.input(for: option))
        return try #require(JSONSerialization.jsonObject(with: data) as? NSDictionary)
    }

    private var sixty: ServicePriceOption { SampleData.catalog.serviceItems[0].priceOptions[0] }

    // MARK: Request bodies (tech spec 9.5 table)

    @Test func `normal sends the service, duration, price option and both flags false`() throws {
        let json = try body(sheet(mode: .normal, customer: .returning), sixty)
        let startAt = try StoreTime.iso(date: SampleData.businessDate, time: Self.fivePM, timeZone: Self.zone)
        #expect(json == [
            "employeeMembershipId": SampleData.ID.mei,
            "startAt": startAt,
            "customerType": "RETURNING",
            "serviceItemId": SampleData.catalog.serviceItems[0].id,
            "serviceDurationMinutes": 60,
            "servicePriceOptionId": sixty.id,
            "isHighlighted": false,
            "isDispatchExcluded": false,
        ] as NSDictionary)
        #expect(startAt == "2026-12-18T22:00:00.000Z")
    }

    @Test func `dispatch excluded sends isDispatchExcluded true`() throws {
        let json = try body(sheet(mode: .dispatchExcluded), sixty)
        #expect(json["isDispatchExcluded"] as? Bool == true)
        #expect(json["isHighlighted"] as? Bool == false)
        #expect(json["customerType"] is NSNull)
    }

    @Test func `highlighted sends isHighlighted true and leaves isDispatchExcluded to the store setting`() throws {
        let json = try body(sheet(mode: .highlighted, customer: .new), sixty)
        #expect(json["isHighlighted"] as? Bool == true)
        #expect(json["isDispatchExcluded"] == nil)
        #expect(json["customerType"] as? String == "NEW")
        #expect(json["servicePriceOptionId"] as? String == sixty.id)
    }

    @Test func `a placeholder sends only the employee, the start and isPlaceholder`() throws {
        let json = try body(sheet(mode: .placeholder, customer: .new), nil)
        #expect(json == [
            "employeeMembershipId": SampleData.ID.mei,
            "startAt": "2026-12-18T22:00:00.000Z",
            "isPlaceholder": true,
        ] as NSDictionary)
    }

    @Test func `defaults are the first enabled service and the given start time`() {
        let model = sheet(mode: .normal)
        #expect(model.service?.shortName == "大身体")
        #expect(model.priceGroups.map { $0.map(\.durationMinutes) } == [[60], [90], [120]])
        #expect(!model.hasMultiplePrices)
        #expect(model.startTime == Self.fivePM)
        #expect(model.canOpenDetailed)
        model.mode = .placeholder
        #expect(!model.canOpenDetailed)
    }

    @Test func `a start time skipped by daylight saving or a duration of another service is not sent`() {
        let gap = sheet(
            mode: .normal,
            date: BusinessDate(year: 2027, month: 3, day: 14),
            time: ClockTime(hour: 2, minute: 30) ?? Self.fivePM,
        )
        var sent = 0
        gap.onSubmit = { _ in sent += 1 }
        gap.choose(sixty)
        #expect(gap.error == QuickRecordError.invalidStartTime.message)
        let other = sheet(mode: .normal)
        other.onSubmit = { _ in sent += 1 }
        other.choose(SampleData.catalog.serviceItems[2].priceOptions[0])
        #expect(other.error == QuickRecordError.missingOption.message)
        #expect(sent == 0)
    }

    @Test func `the duration tap hands over the body, the sheet's key, the draft and a pending chip`() throws {
        let model = sheet(mode: .dispatchExcluded, customer: .new)
        var submission: QuickRecordModel.Submission?
        model.onSubmit = { submission = $0 }
        model.choose(sixty)
        let sent = try #require(submission)
        #expect(sent.key == model.key)
        #expect(try sent.input == model.input(for: sixty))
        #expect(sent.draft == QuickRecordModel.Draft(
            mode: .dispatchExcluded,
            startTime: Self.fivePM,
            serviceID: model.service?.id,
            customerType: .new,
        ))
        #expect(sent.saving.id == model.key.rawValue)
        #expect(sent.saving.isDispatchExcluded)
        #expect(sent.saving.summary.status == .pending)
        #expect(sent.saving.summary.feeCents == 8000)
    }

    @Test func `detailed carries the employee, time, service and mode without sending`() {
        let model = sheet(mode: .highlighted, customer: .returning)
        var seed: NewRecordSeed?
        model.onDetailed = { seed = $0 }
        model.onSubmit = { _ in Issue.record("nothing is sent") }
        model.openDetailed()
        #expect(seed == NewRecordSeed(
            employeeMembershipID: SampleData.ID.mei,
            businessDate: SampleData.businessDate,
            startTime: Self.fivePM,
            serviceItemID: SampleData.catalog.serviceItems[0].id,
            customerType: .returning,
            mode: .highlighted,
        ))
    }

    // MARK: Background write (work-record-saves.test.ts)

    @Test func `a quick record keeps its slot when the save finishes before sheet dismissal`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        #expect(model.sheet == nil)
        #expect(model.saving.count == 1)
        #expect(model.quickRecordArrival?.waitsForSheet == true)
        #expect(model.rowDisplays[0].track.contains { $0.id == quick.key.rawValue })
        await model.lastQuickWrite?.value
        #expect(model.saving.isEmpty)
        #expect(model.board.value?.rows[0].workRecords.contains { $0.id == "quick-1" } == true)
        #expect(model.rowDisplays[0].track.first { $0.id == quick.key.rawValue }?.record?.id == "quick-1")
        #expect(model.quickRecordArrival?.waitsForSheet == true)
        model.sheetDismissed()
        #expect(model.quickRecordArrival?.waitsForSheet == false)
        #expect(harness.server.boardReads.value == [SampleData.businessDate])
        #expect(harness.server.quickRecords.value.first?.key == quick.key)
        #expect(harness.toast?.message == tr("记工已保存"))
        // The echo of this save arrives after the read that already shows it: nothing more is read.
        await model.handle(.entity(type: "work_record", businessDate: SampleData.businessDate, revision: harness.server.revision.value))
        await model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value.count == 1)
    }

    @Test func `independent quick records are written side by side`() async throws {
        let harness = try await BoardHarness.started()
        let gate = Gate()
        harness.server.quickGate.setValue(gate)
        let model = harness.model
        let rows = try #require(model.board.value?.rows)
        for row in rows.prefix(2) {
            model.openQuickRecord(for: row)
            guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
            quick.choose(sixty)
        }
        #expect(await harness.eventually { harness.server.quickRecords.value.count == 2 })
        #expect(model.saving.count == 2)
        model.sheetDismissed()
        #expect(model.quickRecordArrival?.waitsForSheet == false)
        let keys = harness.server.quickRecords.value.map(\.key)
        #expect(Set(keys).count == 2)
        await gate.open()
        #expect(await harness.eventually { model.saving.isEmpty })
        #expect(model.quickRecordArrival?.waitsForSheet == false)
        #expect(model.quickRecordArrival?.recordID != nil)
    }

    @Test func `an uncertain write keeps its chip and retries the identical body and key`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.networkDown])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[1]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        await model.lastQuickWrite?.value
        #expect(model.saving.first?.isUncertain == true)
        #expect(harness.toast?.message == tr("网络不稳定，结果未确认"))
        await harness.tapToastAction()
        await model.lastQuickWrite?.value
        let sent = harness.server.quickRecords.value
        #expect(sent.count == 2)
        #expect(sent[0].input == sent[1].input && sent[0].key == sent[1].key)
        #expect(model.saving.isEmpty)
        model.retrySaving(sent[0].key.rawValue)
        #expect(harness.server.quickRecords.value.count == 2)
    }

    @Test func `one sheet writes once: a second tap while it closes sends nothing`() async throws {
        let harness = try await BoardHarness.started()
        let gate = Gate()
        harness.server.quickGate.setValue(gate)
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        var submission: QuickRecordModel.Submission?
        let submit = quick.onSubmit
        quick.onSubmit = {
            submission = $0
            submit($0)
        }
        quick.choose(sixty)
        let ninety = SampleData.catalog.serviceItems[0].priceOptions[1]
        quick.choose(ninety)
        quick.openDetailed()
        #expect(model.editorAfterSheet == nil)
        // The board does not take a key it is already writing either.
        try model.submit(#require(submission))
        #expect(model.saving.count == 1)
        await gate.open()
        await model.lastQuickWrite?.value
        quick.choose(ninety)
        await model.lastQuickWrite?.value
        #expect(harness.server.quickRecords.value.count == 1)
        #expect(model.saving.isEmpty)
    }

    @Test func `after a time that does not exist the same sheet can still save`() {
        let model = sheet(
            mode: .normal,
            date: BusinessDate(year: 2027, month: 3, day: 14),
            time: ClockTime(hour: 2, minute: 30) ?? Self.fivePM,
        )
        var sent = 0
        model.onSubmit = { _ in sent += 1 }
        model.choose(sixty)
        #expect(sent == 0)
        model.startTime = Self.fivePM
        model.choose(sixty)
        #expect(sent == 1 && model.error == nil)
    }

    @Test func `a refused write brings the sheet back with its choices, its reason and a new key`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.refused("WORK_RECORD_INVALID", message: "记工内容有误")])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(first) = model.sheet else { Issue.record("no sheet"); return }
        first.mode = .highlighted
        first.customerType = .new
        first.choose(sixty)
        await model.lastQuickWrite?.value
        #expect(model.saving.isEmpty)
        guard case let .quickRecord(restored) = model.sheet else { Issue.record("not restored"); return }
        #expect(restored.draft == first.draft)
        #expect(restored.error == "记工内容有误")
        #expect(restored.key != first.key)
        #expect(harness.server.boardReads.value.isEmpty && harness.server.storeDataReads.value == 0)
    }

    /// today-board.tsx reloads for `SERVICE_PRICE_OPTION_STALE`; the sheet here takes its prices when it opens.
    @Test(arguments: BoardModel.staleCatalogCodes.sorted())
    func `a price that changed is read again before the sheet comes back`(code: String) async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let stale = sixty
        let current = ServicePriceOption(id: "new-price", durationMinutes: 60, priceCents: 9000, position: 0)
        harness.server.catalog.withValue { $0.serviceItems[0].priceOptions[0] = current }
        harness.server.failures.setValue([.refused(code, message: "项目价格档已变动，请刷新后重新选择")])
        let gate = Gate()
        harness.server.readGate.setValue(gate)
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(first) = model.sheet else { Issue.record("no sheet"); return }
        first.customerType = .new
        first.choose(stale)
        #expect(await harness.eventually { harness.server.boardReads.value.count == 1 })
        #expect(model.sheet == nil && model.saving.count == 1)
        await gate.open()
        await model.lastQuickWrite?.value
        #expect(harness.server.storeDataReads.value == 1 && harness.server.boardReads.value.count == 1)
        #expect(model.saving.isEmpty)
        guard case let .quickRecord(restored) = model.sheet else { Issue.record("not restored"); return }
        #expect(restored.priceGroups.first == [current])
        #expect(restored.draft == first.draft)
        #expect(restored.error == "项目价格档已变动，请刷新后重新选择")
    }

    @Test func `the sheet comes back with the reason when the new prices cannot be read`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        harness.server.failures.setValue([.refused("SERVICE_PRICE_OPTION_STALE", message: "项目价格档已变动，请刷新后重新选择")])
        harness.server.readFailures.setValue([.networkDown])
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(first) = model.sheet else { Issue.record("no sheet"); return }
        first.choose(sixty)
        await model.lastQuickWrite?.value
        guard case let .quickRecord(restored) = model.sheet else { Issue.record("not restored"); return }
        #expect(restored.error == "项目价格档已变动，请刷新后重新选择")
        // Still owed, so the next read brings them.
        let isOwed = model.storeDataPending
        #expect(isOwed)
    }

    @Test func `a refused write off screen tells the reason and leaves the new prices for the board's return`() async throws {
        let harness = try await BoardHarness.started()
        let gate = Gate()
        harness.server.quickGate.setValue(gate)
        harness.server.failures.setValue([.refused("SERVICE_PRICE_OPTION_STALE", message: "项目价格档已变动，请刷新后重新选择")])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        model.disappeared()
        await gate.open()
        await model.lastQuickWrite?.value
        #expect(model.sheet == nil && model.saving.isEmpty)
        #expect(harness.toast?.message == "项目价格档已变动，请刷新后重新选择")
        #expect(harness.server.storeDataReads.value == 0)
        await model.appeared().value
        await model.refreshQueue?.settled()
        #expect(harness.server.storeDataReads.value == 1)
    }

    @Test func `a refused write while another day shows only tells the reason`() async throws {
        let harness = try await BoardHarness.started()
        let gate = Gate()
        harness.server.quickGate.setValue(gate)
        harness.server.failures.setValue([.refused("BUSINESS_DAY_CLOSED", kind: .conflict, message: "已日结")])
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        await model.select(SampleData.businessDate.adding(days: -1))
        await gate.open()
        await model.lastQuickWrite?.value
        #expect(model.sheet == nil)
        #expect(harness.toast?.message == "已日结")
        #expect(model.saving.isEmpty)
    }

    @Test func `a record saved for another day than the one on screen waits for that day's read`() async throws {
        let harness = try await BoardHarness.started()
        let gate = Gate()
        harness.server.quickGate.setValue(gate)
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        let yesterday = SampleData.businessDate.adding(days: -1)
        await model.select(yesterday)
        #expect(model.rowDisplays.flatMap(\.track).allSatisfy { $0.id != quick.key.rawValue })
        await gate.open()
        await model.lastQuickWrite?.value
        #expect(model.board.value?.businessDate == yesterday)
        #expect(model.board.value?.rows.flatMap(\.workRecords).contains { $0.id == "quick-1" } == false)
        #expect(harness.server.quickRecords.value.count == 1)
    }
}
