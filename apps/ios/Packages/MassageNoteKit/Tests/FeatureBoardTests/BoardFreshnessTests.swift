@testable import FeatureBoard
import FeatureRecordEditor
import Foundation
import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNStrings
import MNTestSupport
import SwiftUI
import Testing
import UIKit

/// What keeps the board and the shared month calendar current (tech spec 8.5, 9.4): the calendar marks after own
/// writes (`mergeSavedRecord` and `reloadBoardAndCalendar` of massage-note-app.tsx), changes heard while the board is
/// off screen, a change of a date still loading, another date's board while it loads, and a write's answer older than
/// the board. Every request goes to `BoardServer`. A new business day is AppFeature's (`AppModelBusinessDayTests`).
@MainActor
struct BoardFreshnessTests {
    private let today = SampleData.businessDate
    private var sixty: ServicePriceOption { SampleData.catalog.serviceItems[0].priceOptions[0] }

    // MARK: Calendar marks

    @Test func `a quick record on a day without a dot marks it in the cached month without reading it again`() async throws {
        let harness = try await BoardHarness.started()
        try await harness.cacheMonth()
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        await model.lastQuickWrite?.value
        #expect(harness.cachedMonth?.dates == [today])
        #expect(harness.server.calendarReads.value == 1)
    }

    @Test func `a placeholder marks nothing and keeps the cached month`() async throws {
        let harness = try await BoardHarness.started()
        try await harness.cacheMonth()
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.mode = .placeholder
        quick.confirmPlaceholder()
        await model.lastQuickWrite?.value
        #expect(harness.cachedMonth?.dates == [])
    }

    @Test func `a save while the calendar is open shows its dot there`() async throws {
        let harness = try await BoardHarness.started()
        try await harness.cacheMonth()
        let gate = Gate()
        harness.server.quickGate.setValue(gate)
        let model = harness.model
        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.choose(sixty)
        model.openCalendar()
        #expect(model.calendarMarks?.dates == [])
        await gate.open()
        await model.lastQuickWrite?.value
        #expect(await harness.eventually { model.calendarMarks?.dates == [today] })
    }

    @Test func `deletes, undos, gift card changes and saves the marks cannot follow drop the cached months`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let deleted = SampleData.meiRecords[0]

        try await harness.cacheMonth(dates: [today])
        model.finishEditor(.deleted(deleted))
        #expect(await harness.eventually { harness.cachedMonth == nil })
        await model.refreshQueue?.settled()

        try await harness.cacheMonth(dates: [today])
        await harness.tapToastAction()
        #expect(harness.server.restores.value == [deleted.id])
        #expect(harness.cachedMonth == nil)

        try await harness.cacheMonth(dates: [today])
        await model.reloadBoardAndCalendar()
        #expect(harness.cachedMonth == nil)

        // Moved to another day: the day it left may have lost its last record.
        try await harness.cacheMonth(dates: [today])
        var moved = SampleData.meiRecords[1]
        moved.businessDate = today.adding(days: -1)
        moved.version += 1
        model.finishEditor(.saved(moved))
        #expect(harness.cachedMonth == nil)

        // Given to another employee.
        try await harness.cacheMonth(dates: [today])
        var reassigned = SampleData.meiRecords[2]
        reassigned.employeeMembershipId = SampleData.ID.anna
        reassigned.version += 1
        model.finishEditor(.saved(reassigned))
        #expect(harness.cachedMonth == nil)
    }

    @Test func `realtime changes keep the cached months; an editor closed on an unknown result drops them and reads`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        try await harness.cacheMonth(dates: [today])
        await model.handle(.full)
        await model.refreshQueue?.settled()
        #expect(harness.cachedMonth != nil)

        harness.reset()
        model.finishEditor(.unresolved)
        #expect(await harness.eventually { harness.server.boardReads.value == [today] })
        #expect(harness.cachedMonth == nil)
    }

    // MARK: Listening

    /// `activate()` subscribes before it returns, so a change delivered right after it is heard.
    @Test func `a change delivered between activation and the first read is not lost`() async throws {
        let harness = try await BoardHarness.started()
        harness.model.activate()
        harness.server.revision.setValue(41)
        harness.context.changeBus.publish(.entity(type: "work_record", businessDate: today, revision: 41))
        #expect(await harness.eventually { harness.server.boardReads.value == [today] })
        harness.context.changeBus.stop()
    }

    // MARK: Off screen

    @Test func `changes heard while the board is off screen are read once when it returns`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        model.disappeared()
        await model.handle(.entity(type: "work_record", businessDate: today, revision: 90))
        await model.handle(.entity(type: "work_record", businessDate: today, revision: 91))
        await model.handle(.entity(type: "work_record", businessDate: today.adding(days: 3), revision: 92))
        await model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value.isEmpty)

        await model.appeared().value
        await model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value == [today])
        #expect(harness.server.storeDataReads.value == 0)

        harness.reset()
        await model.appeared().value
        await model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value.isEmpty)
    }

    @Test func `a full change off screen is one full read on return; changes the board already shows read nothing`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        model.disappeared()
        for _ in 0 ..< 3 {
            await model.handle(.full)
        }
        #expect(harness.server.boardReads.value.isEmpty)
        await model.appeared().value
        await model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value == [today])
        #expect(harness.server.dayReads.value == 1 && harness.server.storeDataReads.value == 1)

        harness.reset()
        model.disappeared()
        await model.handle(.entity(type: "work_record", businessDate: today, revision: 40))
        await model.appeared().value
        await model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value.isEmpty)
    }

    @Test func `the missed log keeps the strongest scope and stops checking covers past its limit`() {
        var missed = MissedBoardChanges()
        missed.add(.entity(type: "lost_customer", businessDate: nil, revision: 1), scope: .none)
        #expect(missed.scope == .none && missed.changes.isEmpty)
        for revision in 0 ... MissedBoardChanges.limit {
            missed.add(.entity(type: "work_record", businessDate: nil, revision: revision), scope: .board)
        }
        #expect(missed.scope == .board)
        #expect(missed.changes.count == MissedBoardChanges.limit && missed.overflowed)
        missed.add(.full, scope: .full)
        missed.add(.entity(type: "work_record", businessDate: nil, revision: 99), scope: .board)
        let taken = missed.take()
        #expect(taken.scope == .full)
        #expect(missed.scope == .none && missed.changes.isEmpty && !missed.overflowed)
    }

    // MARK: Switching dates

    @Test func `a change of the date being loaded is read after that date's board arrives`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let gate = Gate()
        harness.server.readGate.setValue(gate)
        let tomorrow = today.adding(days: 1)
        let selecting = Task { await model.select(tomorrow) }
        // The read of the new date was answered at revision 40 and waits on the way back.
        #expect(await harness.eventually { harness.server.boardReads.value == [tomorrow] })
        // Today's board does not stay under tomorrow's header.
        #expect(model.board.isLoading && model.board.value == nil)
        #expect(model.title == tr("未来记工"))
        // Another phone adds a record on the new date.
        harness.server.revision.setValue(41)
        let change = Task { await model.handle(.entity(type: "work_record", businessDate: tomorrow, revision: 41)) }
        await gate.open()
        await selecting.value
        await change.value
        await model.refreshQueue?.settled()
        #expect(harness.server.boardReads.value == [tomorrow, tomorrow])
        #expect(model.lastBoardRead == BoardModel.LastBoardRead(date: tomorrow, revision: 41))
    }

    @Test func `a failed read of another date shows only the error, not the previous date's board`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let yesterday = today.adding(days: -1)
        harness.server.readFailures.setValue([.networkDown])
        await model.select(yesterday)
        #expect(model.board.value == nil)
        #expect(model.board.error == .networkDown)
        #expect(model.viewDate == yesterday)
        #expect(model.closingEntryTitle == nil && model.rowDisplays.isEmpty)
        #expect(!model.canAddRecord(to: SampleData.board.rows[0]))
        await model.reload()
        #expect(model.board.value?.businessDate == yesterday)
    }

    // MARK: Write answers

    @Test func `a write's answer older than the record on screen leaves the board and the read in flight alone`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        let shown = try #require(model.board.value?.rows[0].workRecords[0])
        var stale = shown
        stale.version = shown.version - 1
        stale.note = "stale"
        let generation = model.generation
        model.place(stale)
        #expect(model.board.value?.rows[0].workRecords.first { $0.id == shown.id }?.note == shown.note)
        #expect(model.generation == generation)

        var newer = shown
        newer.version = shown.version + 1
        newer.note = "newer"
        model.place(newer)
        #expect(model.board.value?.rows[0].workRecords.first { $0.id == shown.id }?.note == "newer")
        #expect(model.generation == generation + 1)
    }

    // MARK: Mode switch

    @Test func `long mode names wrap onto more lines instead of being cut off`() {
        let english: [QuickRecordMode: String] = [
            .normal: "Normal rotation", .placeholder: "Placeholder",
            .dispatchExcluded: "Exclude from rotation", .highlighted: "Highlight",
        ]
        let chinese: [QuickRecordMode: String] = [
            .normal: "正常排工", .placeholder: "占位", .dispatchExcluded: "不算排工", .highlighted: "高亮标记",
        ]
        // The sheet's width on a 393 pt iPhone, less the page margins.
        let width: CGFloat = 393 - 2 * MNSpace.page
        func height(_ titles: [QuickRecordMode: String]) -> CGFloat {
            let view = QuickModeSwitch(selection: .constant(.dispatchExcluded)) { titles[$0] ?? "" }
            return UIHostingController(rootView: view)
                .sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude))
                .height
        }
        #expect(height(chinese) >= MNSize.touch)
        #expect(height(english) > height(chinese))
    }
}
