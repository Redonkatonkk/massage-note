@testable import AppFeature
import Foundation
import MNCore
import MNModels
import MNRealtime
import MNSession
import MNTestSupport
import Testing

/// A new day while a store is open (`AppModel+BusinessDay.swift`): the web reads the store again when the device's
/// date changes; the app reads the current day and has every page read the new day.
struct AppModelBusinessDayTests {
    /// 9:15 the next morning in the store.
    nonisolated static let nextMorning = SampleData.serverTime.addingTimeInterval(15 * 3600)
    nonisolated static let nextDate = SampleData.businessDate.adding(days: 1)
    nonisolated static let nextDay = CurrentBusinessDay(
        businessDate: nextDate,
        timezone: SampleData.timezone,
        businessCutoffLocal: "22:00",
        serverTime: nextMorning,
    )

    @Test func `returning to the foreground on a new day reads the current day and has every page read again`() async throws {
        let harness = AppHarness()
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        let changes = context.changeBus.changes()
        harness.now.setValue(Self.nextMorning)
        harness.currentDay.setValue(Self.nextDay)
        _ = try await context.calendar.load(storeID: context.storeID, month: SampleData.businessDate)

        harness.model.sceneDidChange(isActive: true)
        await harness.settleDayCheck()

        #expect(harness.currentDayCalls.value == 2)
        #expect(context.currentDay.businessDate == Self.nextDate)
        #expect(context.calendar.peek(storeID: context.storeID, month: SampleData.businessDate) == nil)
        #expect(await received(changes, closing: context) == [.full])
    }

    @Test func `returning to the foreground on the same day reads nothing`() async throws {
        let harness = AppHarness()
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        let changes = context.changeBus.changes()

        harness.model.sceneDidChange(isActive: true)
        await harness.settleDayCheck()

        #expect(harness.model.dayCheck == nil)
        #expect(harness.currentDayCalls.value == 1)
        #expect(await received(changes, closing: context).isEmpty)
    }

    @Test func `a device date the server does not confirm has no page read again`() async throws {
        let harness = AppHarness()
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        let changes = context.changeBus.changes()
        harness.now.setValue(Self.nextMorning)

        harness.model.sceneDidChange(isActive: true)
        await harness.settleDayCheck()

        #expect(harness.currentDayCalls.value == 2)
        #expect(context.currentDay.businessDate == SampleData.businessDate)
        #expect(await received(changes, closing: context).isEmpty)
    }

    @Test func `a failed current-day read still has every page read again`() async throws {
        let harness = AppHarness()
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        let changes = context.changeBus.changes()
        harness.now.setValue(Self.nextMorning)
        harness.openingFails.setValue(true)

        harness.model.sceneDidChange(isActive: true)
        await harness.settleDayCheck()

        #expect(harness.currentDayCalls.value == 2)
        #expect(context.currentDay.businessDate == SampleData.businessDate)
        #expect(await received(changes, closing: context) == [.full])
    }

    @Test func `a new day in the background or offline waits for the foreground and the network`() async throws {
        let harness = AppHarness()
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        let changes = context.changeBus.changes()
        harness.now.setValue(Self.nextMorning)
        harness.currentDay.setValue(Self.nextDay)

        harness.model.sceneDidChange(isActive: false)
        harness.model.checkBusinessDay()
        harness.model.networkDidChange(isOnline: false)
        harness.model.sceneDidChange(isActive: true)
        #expect(harness.model.dayCheck == nil)
        #expect(harness.currentDayCalls.value == 1)

        harness.model.networkDidChange(isOnline: true)
        await harness.settleDayCheck()

        #expect(harness.currentDayCalls.value == 2)
        #expect(context.currentDay.businessDate == Self.nextDate)
        #expect(await received(changes, closing: context) == [.full])
    }

    @Test func `the system's day change while the app is open moves the store to the new day`() async throws {
        let harness = AppHarness()
        let run = Task { await harness.model.run() }
        defer { run.cancel() }
        #expect(await eventually { harness.context?.status.value != nil })
        let context = try #require(harness.context)
        harness.model.sceneDidChange(isActive: true)
        let changes = context.changeBus.changes()
        let collected = Task { await collect(changes) }
        harness.now.setValue(Self.nextMorning)
        harness.currentDay.setValue(Self.nextDay)

        harness.daySignal.yield()

        #expect(await eventually {
            harness.model.dayCheck == nil && context.currentDay.businessDate == Self.nextDate
        })
        context.changeBus.stop()
        #expect(await collected.value == [.full])
        #expect(harness.currentDayCalls.value == 2)
    }

    /// What `changes` delivered so far: stops the bus (which finishes the stream) and collects it.
    private func received(_ changes: AsyncStream<StoreChange>, closing context: StoreContext) async -> [StoreChange] {
        context.changeBus.stop()
        return await collect(changes)
    }
}

private func collect(_ changes: AsyncStream<StoreChange>) async -> [StoreChange] {
    var all: [StoreChange] = []
    for await change in changes {
        all.append(change)
    }
    return all
}
