import Dependencies
@testable import FeatureBoard
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
@testable import MNStrings
import Testing

/// Port of apps/web/app/board-weekly-dispatch.test.tsx ("weekly settings and full-time order"), case by case,
/// plus the page-model cases of tech spec 12.1 (read failure; save success, refusal, uncertainty and 409).
/// The web's dialog maps to the sheet: opening it is a new model and `load()`, cancelling it discards the model.
struct WeeklyDispatchModelTests {

    // MARK: Ported from board-weekly-dispatch.test.tsx

    @Test func `edits attendance without a rotation queue when automatic ordering is off`() async throws {
        let spy = Spy { config in
            config.rotationEnabled = false
            config.fullTimeOrder = nil
        }
        let model = await spy.openedModel()

        #expect(model.rows.map(\.id) == ["P", "A", "B"])
        #expect(model.fullTimeRows.isEmpty && !model.isOrderEditable)
        #expect(model.orderStatus == nil)
        model.toggle(weekday: 0, memberID: "B")
        #expect(await model.save())

        let write = try #require(spy.writes.value.first)
        #expect(write.input == UpdateWeeklyDispatchInput(version: 4, schedule: WeeklyDispatchSchedule()))
        #expect(try Self.json(write.input) == ["version": 4, "schedule": Self.json(WeeklyDispatchSchedule())])
    }

    @Test func `groups employment types and saves all settings once without generating`() async throws {
        let spy = Spy()
        let model = await spy.openedModel()

        #expect(model.rows.map(\.id) == ["B", "A", "P"])
        #expect(model.selectedWeekday == 0)
        model.moveDown("B")
        #expect(model.rows.map(\.id) == ["A", "B", "P"])
        model.toggle(weekday: 0, memberID: "B")
        #expect(await model.save())

        // Only the save is sent: `rank` is unimplemented in the test client, so a call would fail the test.
        #expect(spy.writes.value.count == 1)
        let write = try #require(spy.writes.value.first)
        #expect(write.storeID == "store")
        #expect(write.input.version == 4)
        #expect(write.input.boardVersion == 7)
        #expect(write.input.businessDate == Self.date)
        #expect(write.input.fullTimeOrder == .value(["A", "B"]))
        #expect(write.input.schedule.monday.isEmpty)
        #expect(model.savedCount == 1)
    }

    @Test func `saves attendance without turning the displayed automatic rotation into a manual order`() async throws {
        let spy = Spy()
        let model = await spy.openedModel()

        model.toggle(weekday: 0, memberID: "B")
        #expect(await model.save())

        let write = try #require(spy.writes.value.first)
        #expect(write.input == UpdateWeeklyDispatchInput(version: 4, schedule: WeeklyDispatchSchedule()))
    }

    @Test func `reopens the saved order as edited and submits an explicit reset from the automatic preview`() async throws {
        let spy = Spy { config in
            config.savedFullTimeOrder = ["A", "B"]
            config.automaticFullTimeOrder = ["B", "A"]
        }
        let model = await spy.openedModel()

        #expect(model.rows.map(\.id) == ["A", "B", "P"])
        model.restoreAutomaticOrder()
        #expect(model.rows.map(\.id) == ["B", "A", "P"])
        #expect(await model.save())

        let write = try #require(spy.writes.value.first)
        #expect(write.input == UpdateWeeklyDispatchInput(
            version: 4,
            schedule: Self.schedule,
            businessDate: Self.date,
            boardVersion: 7,
            fullTimeOrder: .null,
        ))
        let body = try Self.json(write.input)
        #expect(body["fullTimeOrder"] is NSNull)
        #expect(body["businessDate"] as? String == "2026-11-02")
        #expect(body["boardVersion"] as? Int == 7)
    }

    @Test func `cancels drafts and reloads the saved order on reopening`() async {
        let spy = Spy()
        let first = await spy.openedModel()
        first.moveDown("B")
        #expect(first.rows.map(\.id) == ["A", "B", "P"])

        // 取消 discards the sheet's model; opening it again reads the saved settings.
        let reopened = await spy.openedModel()
        #expect(reopened.rows.map(\.id) == ["B", "A", "P"])
        // 重新读取 inside the sheet starts over the same way.
        await first.load()
        #expect(first.rows.map(\.id) == ["B", "A", "P"])
        #expect(spy.writes.value.isEmpty)
    }

    @Test func `moves complete rows with drags, while check interactions keep order unchanged`() async {
        let spy = Spy()
        let model = await spy.openedModel()

        model.toggle(weekday: 0, memberID: "B")
        model.dragEntered("A")
        #expect(model.rows.map(\.id) == ["B", "A", "P"])

        model.beginDrag("B")
        model.dragEntered("A")
        model.endDrag()
        #expect(model.rows.map(\.id) == ["A", "B", "P"])
        #expect(model.draggingID == nil)
    }

    @Test func `opens initialization when the order needs setup and preserves the draft on conflict`() async {
        let spy = Spy { config in config.fullTimeOrder = nil }
        spy.saveFailures.setValue([AppError(kind: .conflict, code: "BOARD_VERSION_CONFLICT", message: "表格已变化")])
        let model = await spy.openedModel()

        #expect(model.needsSetup)
        inChinese { #expect(model.orderStatus == "待确认顺序") }
        model.toggle(weekday: 1, memberID: "P")
        let draft = model.input
        #expect(await !model.save())

        guard case let .conflict(error) = model.saveState else {
            Issue.record("expected a conflict, got \(model.saveState)")
            return
        }
        #expect(error.displayMessage.contains("表格已变化"))
        #expect(model.input == draft)
        // Without a saved or computed order, the full-time staff start in member order (A before B).
        #expect(draft.fullTimeOrder == .value(["A", "B"]) && draft.boardVersion == 7 && draft.businessDate == Self.date)
        #expect(spy.writes.value.count == 1)
        #expect(model.savedCount == 0)
    }

    @Test func `keeps closed-day order read-only while saving weekly attendance`() async throws {
        let spy = Spy { config in config.orderReadOnly = true }
        let model = await spy.openedModel()

        #expect(!model.isOrderEditable && !model.canReorder && !model.canRestoreAutomatic)
        inChinese { #expect(model.orderStatus == "顺序只读") }
        model.moveDown("B")
        model.beginDrag("B")
        model.dragEntered("A")
        #expect(model.rows.map(\.id) == ["B", "A", "P"])
        model.toggle(weekday: 2, memberID: "A")
        #expect(model.isScheduled(weekday: 2, memberID: "A"))
        model.toggle(weekday: 2, memberID: "A")
        #expect(await model.save())

        let write = try #require(spy.writes.value.first)
        #expect(write.input == UpdateWeeklyDispatchInput(version: 4, schedule: Self.schedule))
    }

    // MARK: Reading

    @Test func `a failed read shows the error and nothing can be saved until a retry succeeds`() async {
        let spy = Spy()
        spy.readFailures.setValue([AppError(kind: .network, code: AppError.Code.network)])
        let model = spy.model()

        await model.loadIfNeeded()
        #expect(model.config.error?.kind == .network)
        #expect(!model.canSave)
        #expect(await !model.save())
        #expect(spy.writes.value.isEmpty)

        await model.load()
        #expect(model.config.value != nil && model.canSave)
        await model.loadIfNeeded()
        #expect(spy.reads.value == 2)
    }

    @Test func `the form lists active service providers only and completes the full-time order`() async {
        let spy = Spy(members: Self.members + [
            Self.member("C", .fullTime),
            Self.member("X", .fullTime, status: "INACTIVE"),
            Self.member("D", .partTime, deleted: true),
            Self.member("O", nil, serves: false),
            Self.member("N", nil),
        ]) { config in
            config.schedule.monday = ["B", "X", "D", "O", "gone"]
            config.fullTimeOrder = ["X", "B", "A"]
        }
        let model = await spy.openedModel()

        #expect(model.employees.map(\.id) == ["P", "A", "B", "C", "N"])
        #expect(model.schedule.monday == ["B"])
        #expect(model.fullOrder == ["B", "A", "C"])
        #expect(model.rows.map(\.id) == ["B", "A", "C", "P", "N"])
        #expect(model.otherRows.map(\.employment) == [.partTime, .notSet])
    }

    @Test func `reading again after a conflict also reads the members, so a colleague added meanwhile stays scheduled`() async throws {
        let spy = Spy()
        spy.saveFailures.setValue([AppError(kind: .conflict, code: "STORE_VERSION_CONFLICT", message: "店铺设置已经变化")])
        let model = await spy.openedModel()
        #expect(spy.memberReads.value == 0)
        #expect(await !model.save())

        // Another device added C and put them on Monday and in the full-time order.
        let members = Self.members + [Self.member("C", .fullTime)]
        spy.serverMembers.setValue(members)
        spy.config.withValue {
            $0.version = 5
            $0.schedule.monday = ["B", "C"]
            $0.fullTimeOrder = ["C", "B", "A"]
        }
        await model.load()
        #expect(spy.memberReads.value == 1)
        #expect(model.rows.map(\.id) == ["C", "B", "A", "P"])
        model.toggle(weekday: 1, memberID: "A")
        #expect(await model.save())
        let input = try #require(spy.writes.value.last?.input)
        #expect(input.version == 5)
        #expect(input.schedule.monday == ["B", "C"] && input.schedule.tuesday == ["A"])
    }

    @Test func `opening with a schedule that names someone unknown reads the members first`() async {
        let spy = Spy { $0.schedule.monday = ["B", "C"] }
        let members = Self.members + [Self.member("C", .partTime)]
        spy.serverMembers.setValue(members)
        let model = await spy.openedModel()
        #expect(spy.memberReads.value == 1)
        #expect(model.rows.map(\.id) == ["B", "A", "P", "C"])
        #expect(model.input.schedule.monday == ["B", "C"])
    }

    @Test func `without the members the load fails instead of showing a shortened schedule`() async {
        let spy = Spy { $0.schedule.monday = ["B", "C"] }
        spy.memberFailures.setValue([AppError(kind: .network, code: AppError.Code.network)])
        let members = Self.members + [Self.member("C", .partTime)]
        spy.serverMembers.setValue(members)
        let model = await spy.openedModel()
        #expect(model.config.error?.kind == .network)
        #expect(!model.canSave)
        await model.load()
        #expect(model.canSave && model.input.schedule.monday == ["B", "C"])
    }

    @Test func `the date label and order state follow the web's wording and precedence`() async {
        let automatic = await Spy().openedModel()
        let manual = await Spy { config in
            config.savedFullTimeOrder = ["A", "B"]
            config.automaticFullTimeOrder = ["B", "A"]
        }.openedModel()
        let plain = await Spy { config in config.rotationEnabled = false }.openedModel()

        inChinese {
            #expect(automatic.dateLabel == "11月2日 周一 全职顺序")
            #expect(plain.dateLabel == "11月2日 周一")
            #expect(automatic.orderStatus == "自动轮转")
            #expect(manual.orderStatus == "人工顺序")
        }
        inEnglish {
            #expect(automatic.dateLabel == "Full-time order · Mon, Nov 2")
            #expect(manual.orderStatus == "Manual order")
        }
        #expect(!automatic.showsGenerateHint)

        manual.restoreAutomaticOrder()
        #expect(manual.showsGenerateHint && manual.usingAutomatic)
        inChinese { #expect(manual.orderStatus == "自动顺序预览") }
        // Moving after the reset leaves the preview. Back at the saved order, nothing about the order is sent.
        manual.moveUp("A")
        #expect(!manual.usingAutomatic && !manual.orderChanged)
        #expect(manual.input.fullTimeOrder == nil && manual.input.businessDate == nil)
        inChinese { #expect(manual.orderStatus == "人工顺序") }
    }

    @Test func `moving up and down stops at the ends of the full-time order`() async {
        let model = await Spy().openedModel()

        #expect(!model.canMove("B", by: -1) && model.canMove("B", by: 1))
        #expect(model.canMove("A", by: -1) && !model.canMove("A", by: 1))
        #expect(!model.canMove("P", by: -1))
        model.moveUp("B")
        model.moveDown("A")
        model.move("P", onto: "A")
        #expect(model.fullOrder == ["B", "A"])
        model.moveUp("A")
        #expect(model.fullOrder == ["A", "B"])
    }

    // MARK: Saving (tech spec 7.6)

    @Test func `nothing is saved while 重新读取 runs, because the read replaces the draft`() async {
        let (release, releaser) = AsyncStream<Void>.makeStream()
        let reads = LockIsolated(0)
        let config = Self.config
        let model = withDependencies {
            $0.uuid = .incrementing
            $0.boardClient.weeklyDispatch = { _, _ in
                let read = reads.withValue { count in
                    count += 1
                    return count
                }
                if read > 1 {
                    for await _ in release {
                        break
                    }
                }
                return config
            }
        } operation: {
            WeeklyDispatchModel(storeID: "store", businessDate: Self.date, members: { Self.members })
        }
        await model.load()
        #expect(model.canSave)

        let reread = Task { await model.load() }
        while !model.config.isLoading {
            await Task.yield()
        }
        #expect(!model.canSave)
        // `saveWeeklyDispatch` is unimplemented here: a write would fail the test.
        #expect(await !model.save())
        releaser.yield()
        await reread.value
        #expect(model.canSave && reads.value == 2)
    }

    @Test func `an uncertain save retries with the same key until the draft changes`() async {
        let spy = Spy()
        let network = AppError(kind: .network, code: AppError.Code.network)
        spy.saveFailures.setValue([network, network])
        let model = await spy.openedModel()

        #expect(await !model.save())
        #expect(model.saveState == .uncertain(network))
        #expect(model.isRetry)
        #expect(await !model.save())
        model.toggle(weekday: 6, memberID: "A")
        #expect(!model.isRetry)
        #expect(await model.save())

        let keys = spy.writes.value.map(\.key)
        #expect(keys.count == 3)
        #expect(keys[0] == keys[1])
        #expect(keys[2] != keys[0])
        #expect(model.saveState == .idle)
    }

    @Test func `a refused save shows a toast, keeps the draft and sends a new key next time`() async {
        let spy = Spy()
        let refused = AppError(kind: .validation, code: "WEEKLY_DISPATCH_MEMBER_INVALID", message: "排工表中包含已停用或不可参与记工的员工，请刷新后重试")
        spy.saveFailures.setValue([refused])
        let toasts = ToastCenter()
        let model = await spy.openedModel(toasts: toasts)
        model.toggle(weekday: 3, memberID: "P")
        let draft = model.input

        #expect(await !model.save())
        #expect(toasts.current?.message == refused.displayMessage)
        #expect(toasts.current?.style == .error)
        #expect(model.saveState == .idle)
        #expect(model.input == draft)
        #expect(await model.save())

        let keys = spy.writes.value.map(\.key)
        #expect(keys.count == 2 && keys[0] != keys[1])
    }

    @Test func `a conflict is never re-sent and re-reading starts a new draft with a new key`() async {
        let spy = Spy()
        let conflict = AppError(kind: .conflict, code: "STORE_VERSION_CONFLICT", message: "店铺设置已经变化，请刷新后重试")
        spy.saveFailures.setValue([conflict])
        let toasts = ToastCenter()
        let model = await spy.openedModel(toasts: toasts)
        model.toggle(weekday: 0, memberID: "A")

        #expect(await !model.save())
        #expect(model.saveState == .conflict(conflict))
        #expect(toasts.current == nil)
        #expect(spy.writes.value.count == 1)

        spy.config.withValue { $0.version = 5 }
        await model.load()
        #expect(model.saveState == .idle)
        #expect(!model.isScheduled(weekday: 0, memberID: "A"))
        #expect(await model.save())

        let writes = spy.writes.value
        #expect(writes.count == 2)
        #expect(writes[1].input.version == 5)
        #expect(writes[1].key != writes[0].key)
    }
}

// MARK: - Fixtures and spy

extension WeeklyDispatchModelTests {
    static let date = BusinessDate(year: 2026, month: 11, day: 2)
    static let schedule = WeeklyDispatchSchedule(monday: ["B"])

    /// The web test's members: P part time, A and B full time.
    static let members = [member("P", .partTime), member("A", .fullTime), member("B", .fullTime)]

    /// The web test's `config`.
    static let config = WeeklyDispatchConfig(
        rotationEnabled: true,
        businessDate: date,
        boardVersion: 7,
        fullTimeOrder: ["B", "A"],
        missingDate: nil,
        orderReadOnly: false,
        version: 4,
        effectiveFrom: nil,
        schedule: schedule,
    )

    static func member(
        _ id: String,
        _ employmentType: EmploymentType?,
        status: String = "ACTIVE",
        deleted: Bool = false,
        serves: Bool = true,
    ) -> StoreMember {
        StoreMember(
            id: id,
            role: .employee,
            displayName: id,
            isServiceProvider: serves,
            employmentType: employmentType,
            status: status,
            version: 1,
            closingDeliveryEnabled: false,
            deletedAt: deleted ? Date(timeIntervalSince1970: 1_790_000_000) : nil,
        )
    }

    /// The JSON object the app sends (`MNJSON.encoder`), to check which keys are present and which are null.
    static func json(_ value: some Encodable) throws -> NSDictionary {
        let data = try MNJSON.encoder.encode(value)
        return try #require(JSONSerialization.jsonObject(with: data) as? NSDictionary)
    }

    nonisolated struct Write: Sendable {
        let storeID: String
        let input: UpdateWeeklyDispatchInput
        let key: IdempotencyKey
    }

    /// Answers `weeklyDispatch` with `config` and records `saveWeeklyDispatch`. Each scripted failure is used once.
    final class Spy {
        let config: LockIsolated<WeeklyDispatchConfig>
        /// The list the app holds (`StoreContext.members`), and the server's, which a member read copies into it.
        let members: LockIsolated<[StoreMember]>
        let serverMembers: LockIsolated<[StoreMember]>
        let memberReads = LockIsolated(0)
        let memberFailures = LockIsolated<[AppError]>([])
        let reads = LockIsolated(0)
        let writes = LockIsolated<[Write]>([])
        let readFailures = LockIsolated<[AppError]>([])
        let saveFailures = LockIsolated<[AppError]>([])

        init(members: [StoreMember] = WeeklyDispatchModelTests.members, configure: (inout WeeklyDispatchConfig) -> Void = { _ in }) {
            var config = WeeklyDispatchModelTests.config
            configure(&config)
            let configured = config
            self.config = LockIsolated(configured)
            self.members = LockIsolated(members)
            serverMembers = LockIsolated(members)
        }

        func model(toasts: ToastCenter? = nil) -> WeeklyDispatchModel {
            let (config, reads, writes) = (config, reads, writes)
            let (readFailures, saveFailures) = (readFailures, saveFailures)
            let (members, serverMembers) = (members, serverMembers)
            let (memberReads, memberFailures) = (memberReads, memberFailures)
            let date = WeeklyDispatchModelTests.date
            return withDependencies {
                $0.uuid = .incrementing
                $0.boardClient.weeklyDispatch = { storeID, businessDate in
                    #expect(storeID == "store" && businessDate == date)
                    reads.withValue { $0 += 1 }
                    if let failure = readFailures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
                    return config.value
                }
                $0.boardClient.saveWeeklyDispatch = { storeID, input, key in
                    writes.withValue { $0.append(Write(storeID: storeID, input: input, key: key)) }
                    if let failure = saveFailures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
                }
            } operation: {
                WeeklyDispatchModel(
                    storeID: "store",
                    businessDate: date,
                    members: { members.value },
                    refreshMembers: {
                        memberReads.withValue { $0 += 1 }
                        if let failure = memberFailures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
                        members.setValue(serverMembers.value)
                    },
                    toasts: toasts,
                )
            }
        }

        /// A model whose sheet has opened (the read has finished).
        func openedModel(toasts: ToastCenter? = nil) async -> WeeklyDispatchModel {
            let model = model(toasts: toasts)
            await model.loadIfNeeded()
            return model
        }
    }

    func inEnglish(_ body: () -> Void) {
        MNStrings.$languageOverride.withValue(.english, operation: body)
    }

    func inChinese(_ body: () -> Void) {
        MNStrings.$languageOverride.withValue(.chinese, operation: body)
    }
}
