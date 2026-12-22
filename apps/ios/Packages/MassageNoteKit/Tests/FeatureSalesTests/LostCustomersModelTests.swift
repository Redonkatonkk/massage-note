@testable import FeatureSales
import Foundation
import MNCore
import MNModels
import MNRealtime
import MNStrings
import MNTestSupport
import Testing

/// Ported from `apps/web/app/lost-customers.test.tsx` where it applies.
@MainActor
struct LostCustomersModelTests {
    private let today = SalesHarness.today
    private let yesterday = BusinessDate(year: 2026, month: 12, day: 17)
    private let record = SampleData.lostCustomers[0]

    // MARK: Reads

    @Test func `the first appearance reads the day's list once`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        #expect(harness.server.lostReads.value == [today])
        #expect(model.isVisible)
        #expect(model.canAdd)
        #expect(model.rows == [LostCustomerRow(
            record: record,
            time: ClockTime(rawValue: "15:15")?.display ?? "",
            count: tr("%d 位", 2),
            isWalkIn: true,
            note: nil,
        )])
    }

    @Test func `one customer and a note show on the row`() {
        var single = record
        single.customerCount = 1
        single.note = "Waited too long"
        let row = LostCustomersModel.row(single)
        #expect(row.count == tr("1 位"))
        #expect(row.note == "Waited too long")
    }

    @Test func `the server refusing another day's list hides the panel`() async throws {
        let harness = try await SalesHarness()
        harness.server.readFailures.setValue([.refused("LOST_CUSTOMER_HISTORY_FORBIDDEN", kind: .forbidden)])
        let model = harness.lostCustomers(date: yesterday)
        await model.appear()
        #expect(model.isForbidden)
        #expect(!model.isVisible)
    }

    @Test func `an employee on another day reads nothing`() async throws {
        let harness = try await SalesHarness(membership: SalesHarness.employee)
        let model = harness.lostCustomers(date: yesterday)
        await model.appear()
        #expect(harness.reads == 0)
        #expect(!model.isVisible)

        let current = harness.lostCustomers()
        await current.appear()
        #expect(harness.reads == 1)
        #expect(current.access == SalesAccess(isVisible: true, canEdit: true))
    }

    @Test func `a failed read can be retried and blocks adding`() async throws {
        let harness = try await SalesHarness()
        harness.server.readFailures.setValue([.networkDown])
        let model = harness.lostCustomers()
        await model.appear()
        #expect(model.records.error == .networkDown)
        #expect(!model.canAdd)
        await model.reload()
        #expect(model.records.value == SampleData.lostCustomers)
        #expect(model.canAdd)
    }

    @Test func `realtime reads again only for this day's lost customers, imports and full syncs`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        let listening = Task { await model.observeChanges() }
        defer { listening.cancel() }
        await harness.settle()
        let bus = harness.context.changeBus

        for type in ["work_record", "daily_board", "gift_card_sale", "employee_closing_delivery", "store_membership"] {
            bus.publish(.entity(type: type, businessDate: today, revision: 5))
        }
        bus.publish(.entity(type: "lost_customer", businessDate: yesterday, revision: 6))
        await harness.settle()
        #expect(harness.reads == 1)

        bus.publish(.entity(type: "lost_customer", businessDate: today, revision: 7))
        #expect(await harness.eventually { harness.reads == 2 })
        await harness.settle()
        bus.publish(.entity(type: "store", businessDate: nil, revision: 8))
        #expect(await harness.eventually { harness.reads == 3 })
        await harness.settle()
        bus.publish(.full)
        #expect(await harness.eventually { harness.reads == 4 })
    }

    // MARK: Coming back on screen (tech spec 8.4)

    /// The view on screen, as its two `.task`s run the model; cancelling the task is the view going away.
    private func show(_ model: LostCustomersModel, _ harness: SalesHarness) async -> Task<Void, Never> {
        let listening = Task { await model.observeChanges() }
        await model.appear()
        await harness.settle()
        return listening
    }

    private func hide(_ listening: Task<Void, Never>, _ harness: SalesHarness) async {
        listening.cancel()
        await harness.settle()
    }

    @Test func `coming back with no change to the list meanwhile reads nothing`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        let first = await show(model, harness)
        #expect(harness.reads == 1)
        await hide(first, harness)
        // The record editor's own save echoes as a work record change; it does not touch this list.
        harness.context.changeBus.publish(.entity(type: "work_record", businessDate: today, revision: 5))
        harness.context.changeBus.publish(.entity(type: "lost_customer", businessDate: yesterday, revision: 6))
        await harness.settle()

        let second = await show(model, harness)
        defer { second.cancel() }
        await harness.settle()
        #expect(harness.reads == 1)
    }

    @Test func `a change to the list while away reads once on return`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        let first = await show(model, harness)
        await hide(first, harness)
        let bus = harness.context.changeBus
        bus.publish(.entity(type: "lost_customer", businessDate: today, revision: 5))
        bus.publish(.full)
        await harness.settle()
        #expect(harness.reads == 1)

        let second = await show(model, harness)
        defer { second.cancel() }
        #expect(await harness.eventually { harness.reads == 2 })
        await harness.settle()
        #expect(harness.reads == 2)

        bus.publish(.entity(type: "lost_customer", businessDate: today, revision: 7))
        #expect(await harness.eventually { harness.reads == 3 })
    }

    @Test func `a failed read is tried again on return`() async throws {
        let harness = try await SalesHarness()
        harness.server.readFailures.setValue([.networkDown])
        let model = harness.lostCustomers()
        let first = await show(model, harness)
        #expect(model.records.error == .networkDown)
        await hide(first, harness)

        let second = await show(model, harness)
        defer { second.cancel() }
        #expect(await harness.eventually { model.records.value == SampleData.lostCustomers })
        #expect(harness.reads == 2)
    }

    // MARK: Writes (lost-customers.test.tsx)

    @Test func `a new walk-in record sends every field`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        model.openCreate()
        let form = try #require(model.form)
        #expect(form.title == tr("记录跑客"))
        #expect(form.time == ClockTime(rawValue: "18:15"))
        #expect(form.count == 1)
        #expect(!form.isWalkIn)
        form.isWalkIn = true
        await form.save()

        let expected = CreateLostCustomerInput(
            businessDate: today, occurredTime: "18:15", note: "", customerCount: 1, isWalkIn: true,
        )
        #expect(harness.writes == [.lostCustomer(.create(expected))])
        #expect(harness.toasts.current?.message == tr("跑客记录已保存"))
        #expect(model.form == nil)
        #expect(harness.reads == 2)
    }

    @Test func `a change sends the version and every field`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        model.openEdit(record)
        let form = try #require(model.form)
        #expect(form.title == tr("修改跑客记录"))
        #expect(form.time == ClockTime(rawValue: "15:15"))
        #expect(form.count == 2)
        #expect(form.isWalkIn)
        form.isWalkIn = false
        form.setNote("Too busy")
        await form.save()

        let expected = UpdateLostCustomerInput(
            version: 1, occurredTime: "15:15", note: "Too busy", customerCount: 2, isWalkIn: false,
        )
        #expect(harness.writes == [.lostCustomer(.update(id: record.id, expected))])
        #expect(model.form == nil)
    }

    @Test func `delete sends the version`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        model.openEdit(record)
        let form = try #require(model.form)
        form.beginDelete()
        #expect(form.isConfirmingDelete)
        await form.confirmDelete()
        #expect(harness.writes == [.lostCustomer(.delete(id: record.id, DeleteLostCustomerInput(version: 1)))])
        #expect(harness.toasts.current?.message == tr("跑客记录已删除"))
        #expect(model.form == nil)
    }

    @Test func `a version conflict closes the form and reads again`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.refused("LOST_CUSTOMER_VERSION_CONFLICT", kind: .conflict)])
        let model = harness.lostCustomers()
        await model.appear()
        model.openEdit(record)
        let form = try #require(model.form)
        form.isWalkIn = false
        await form.save()
        #expect(harness.writes.count == 1)
        #expect(model.form == nil)
        #expect(harness.toasts.current?.message == tr("记录或营业日状态已变化，请刷新后重新核对。"))
        #expect(harness.reads == 2)
    }

    @Test func `an unknown result offers a retry with the same key`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.networkDown])
        let model = harness.lostCustomers()
        await model.appear()
        model.openCreate()
        let form = try #require(model.form)
        await form.save()
        #expect(form.uncertainWrite != nil)
        #expect(!form.canSave)
        #expect(model.form === form)
        #expect(await harness.eventually { harness.reads == 2 })

        await form.retry()
        #expect(harness.writes.count == 2)
        #expect(harness.writes[0] == harness.writes[1])
        #expect(harness.keys[0] == harness.keys[1])
        #expect(model.form == nil)
    }

    @Test func `a refused write keeps the form and uses a new key next time`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.refused("LOST_CUSTOMER_FUTURE_DATE")])
        let model = harness.lostCustomers()
        await model.appear()
        model.openCreate()
        let form = try #require(model.form)
        await form.save()
        #expect(harness.toasts.current?.message == "refused LOST_CUSTOMER_FUTURE_DATE")
        #expect(model.form === form)
        await form.save()
        #expect(harness.keys.count == 2)
        #expect(harness.keys[0] != harness.keys[1])
    }

    // MARK: Leaving

    @Test func `an untouched form closes at once, a changed one asks and blocks the swipe`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        model.openEdit(record)
        let untouched = try #require(model.form)
        #expect(!untouched.blocksInteractiveDismiss)
        untouched.requestClose()
        #expect(model.form == nil)

        model.openCreate()
        let form = try #require(model.form)
        #expect(!form.hasChanges)
        form.setNote("Too busy")
        #expect(form.blocksInteractiveDismiss)
        form.requestClose()
        #expect(form.isConfirmingDiscard)
        #expect(model.form === form)

        await form.close()
        #expect(model.form == nil)
        #expect(harness.writes.isEmpty)
        await harness.settle()
        #expect(harness.reads == 1)
    }

    /// Entering the same customers again would use a new key, and the server would record them twice.
    @Test func `closing after an unknown result asks first, and 重试 there still uses the same key`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.networkDown])
        let model = harness.lostCustomers()
        await model.appear()
        model.openCreate()
        let form = try #require(model.form)
        await form.save()
        #expect(!form.hasChanges)
        #expect(form.blocksInteractiveDismiss)
        form.requestClose()
        #expect(form.isConfirmingUnconfirmedClose)
        #expect(!form.isConfirmingDiscard)
        #expect(model.form === form)

        await form.retry()
        #expect(harness.writes.count == 2)
        #expect(harness.writes[0] == harness.writes[1])
        #expect(harness.keys[0] == harness.keys[1])
        #expect(model.form == nil)
    }

    @Test func `closing in spite of an unknown result reads the list once more`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.networkDown])
        let model = harness.lostCustomers()
        await model.appear()
        model.openCreate()
        let form = try #require(model.form)
        await form.save()
        #expect(await harness.eventually { harness.reads == 2 })
        await harness.settle()
        form.requestClose()

        await form.close()
        #expect(model.form == nil)
        #expect(!form.isConfirmingUnconfirmedClose)
        #expect(harness.writes.count == 1)
        #expect(await harness.eventually { harness.reads == 3 })
    }

    // MARK: Fields and rules

    @Test func `the number of customers is a whole number from 1 to 999`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        model.openCreate()
        let form = try #require(model.form)
        form.setCountText("0")
        #expect(form.count == nil)
        #expect(!form.canSave)
        await form.save()
        #expect(harness.writes.isEmpty)
        form.setCountText("12a")
        #expect(form.countText == "12")
        form.setCountText("1000")
        #expect(form.countText == "100")
        form.setCountText("")
        #expect(form.count == nil)
        form.setCount(1200)
        #expect(form.count == 999)
        form.setCount(0)
        #expect(form.count == 1)
    }

    @Test func `the note keeps at most 500 characters`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        model.openCreate()
        let form = try #require(model.form)
        form.setNote(String(repeating: "很", count: 600))
        #expect(form.note.count == 500)
    }

    @Test func `a closed day lists records but writes nothing`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers(isDayClosed: true)
        await model.appear()
        #expect(model.isVisible)
        #expect(model.rows.count == 1)
        #expect(!model.canAdd)
        model.openCreate()
        model.openEdit(record)
        #expect(model.form == nil)
    }

    @Test func `closing the day stops editing`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers()
        await model.appear()
        #expect(model.access.canEdit)
        model.setDayClosed(true)
        #expect(!model.access.canEdit)
    }

    @Test func `a future day cannot take records`() async throws {
        let harness = try await SalesHarness()
        let model = harness.lostCustomers(date: BusinessDate(year: 2026, month: 12, day: 19))
        await model.appear()
        #expect(model.isVisible)
        #expect(!model.canAdd)
    }
}
