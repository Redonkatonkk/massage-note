import Dependencies
@testable import FeatureBoard
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
@testable import MNSharedUI
import MNTestSupport
import Observation

/// A board write as the server received it.
nonisolated enum SentBoardWrite: Equatable, Sendable {
    case hide(rowID: String, UpdateBoardRowInput)
    case reorder(ReorderBoardInput)
    case rank(RankBoardInput)
    case add(AddBoardRowInput)
    case clockIn
}

/// Holds requests until `open()`: proves writes run side by side.
actor Gate {
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private var isOpen = false

    func wait() async {
        guard !isOpen else { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func open() {
        isOpen = true
        for waiter in waiters {
            waiter.resume()
        }
        waiters = []
    }
}

/// Plays the endpoints the board page uses. Boards default to SampleData's day under the requested date; every
/// write bumps the store revision, and each response carries the current one.
final nonisolated class BoardServer: Sendable {
    let boards: LockIsolated<[BusinessDate: BoardResponse]>
    let revision = LockIsolated(40)
    /// The `X-Massage-Weekly-Dispatch: settled` header of board responses.
    let settled = LockIsolated(false)
    let boardReads = LockIsolated<[BusinessDate]>([])
    let applies = LockIsolated<[BusinessDate]>([])
    let dayReads = LockIsolated(0)
    let storeDataReads = LockIsolated(0)
    let writes = LockIsolated<[SentBoardWrite]>([])
    let keys = LockIsolated<[IdempotencyKey]>([])
    /// Consumed one per write (board writes and quick records); a write with none left succeeds.
    let failures = LockIsolated<[AppError]>([])
    let rowUpdate = LockIsolated(UpdateBoardRowResponse(
        row: .init(id: "", membershipId: "", isHidden: true, version: 4),
        board: .init(id: SampleData.ID.board, version: 15),
        removed: false,
    ))
    let quickRecords = LockIsolated<[(input: CreateWorkRecordInput, key: IdempotencyKey)]>([])
    let restores = LockIsolated<[String]>([])
    let quickGate = LockIsolated<Gate?>(nil)
    /// Holds the answer of board writes until opened.
    let writeGate = LockIsolated<Gate?>(nil)
    /// What the next store-data read answers.
    let catalog = LockIsolated(SampleData.catalog)
    let members = LockIsolated(SampleData.members)
    /// Consumed one per board read.
    let readFailures = LockIsolated<[AppError]>([])
    /// Holds board responses (already made, at the revision of the moment) until opened.
    let readGate = LockIsolated<Gate?>(nil)
    /// The device's clock (`\.date`).
    let now = LockIsolated(SampleData.serverTime)
    /// The server's current business day.
    let currentDay = LockIsolated(SampleData.currentBusinessDay)
    /// The calendar marks every month read answers, and how many months were read.
    let openWorkDates = LockIsolated(OpenWorkDatesResponse())
    let calendarReads = LockIsolated(0)

    init(board: BoardResponse) {
        boards = LockIsolated([board.businessDate: board])
    }

    func board(_ date: BusinessDate) throws -> APIResponse<BoardResponse> {
        boardReads.withValue { $0.append(date) }
        if let failure = readFailures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
        var board = boards.value[date] ?? SampleData.board
        board.businessDate = date
        return APIResponse(body: board, storeRevision: revision.value, weeklyDispatchSettled: settled.value)
    }

    /// `board(_:)` behind `readGate`: the response is made first, so a commit while it waits is not in it.
    func gatedBoard(_ date: BusinessDate) async throws -> APIResponse<BoardResponse> {
        let response = try board(date)
        if let gate = readGate.value { await gate.wait() }
        return response
    }

    func write(_ write: SentBoardWrite, _ key: IdempotencyKey) async throws {
        writes.withValue { $0.append(write) }
        keys.withValue { $0.append(key) }
        if let gate = writeGate.value { await gate.wait() }
        if let failure = failures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
        revision.withValue { $0 += 1 }
    }

    func createQuick(_ input: CreateWorkRecordInput, _ key: IdempotencyKey) async throws -> WorkRecord {
        let number = quickRecords.withValue { records in
            records.append((input, key))
            return records.count
        }
        if let gate = quickGate.value { await gate.wait() }
        if let failure = failures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
        revision.withValue { $0 += 1 }
        let record = Self.record(for: input, id: "quick-\(number)")
        // Later reads of that day include the record, as the server's would.
        boards.withValue { boards in
            var board = boards[record.businessDate] ?? SampleData.board
            board.businessDate = record.businessDate
            if let index = board.rows.firstIndex(where: { $0.membershipId == record.employeeMembershipId }) {
                board.rows[index].workRecords.append(record)
            }
            boards[record.businessDate] = board
        }
        return record
    }

    /// The record the server makes of a quick record.
    static func record(for input: CreateWorkRecordInput, id: String) -> WorkRecord {
        var record = SampleData.meiRecords[3]
        record.id = id
        record.employeeMembershipId = input.employeeMembershipId
        record.startAt = input.startAt
        record.status = input.isPlaceholder == true ? .placeholder : .pendingPayment
        record.isDispatchExcluded = input.isDispatchExcluded == true
        record.isHighlighted = input.isHighlighted == true
        return record
    }
}

/// A board model for SampleData's store on 2026-12-18 at 18:15 in the store, wired to a `BoardServer`, its stack on
/// screen. The current day and the store data are read before the model starts, and the counters reset after.
@MainActor
struct BoardHarness {
    let model: BoardModel
    let server: BoardServer
    let toasts: ToastCenter
    private let toastLog: ToastLog
    let context: StoreContext

    static let owner = SampleData.ownerMe.memberships[0]
    static let employee = SampleData.employeeMe.memberships[0]
    static let today = SampleData.businessDate

    init(membership: MembershipSummary = owner, board: BoardResponse = SampleData.board) async throws {
        let server = BoardServer(board: board)
        let toasts = ToastCenter()
        let (context, model) = withDependencies {
            $0.date = DateGenerator { server.now.value }
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.uuid = .incrementing
            $0.boardClient.currentDay = { _ in
                server.dayReads.withValue { $0 += 1 }
                return APIResponse(body: server.currentDay.value, storeRevision: server.revision.value)
            }
            $0.boardClient.board = { _, date in try await server.gatedBoard(date) }
            $0.boardClient.openWorkDates = { _, _, _ in
                server.calendarReads.withValue { $0 += 1 }
                return server.openWorkDates.value
            }
            $0.boardClient.applyWeeklyDispatch = { _, date, _ in
                server.applies.withValue { $0.append(date) }
                return ApplyWeeklyDispatchResponse(applied: false)
            }
            $0.boardClient.setRowHidden = { _, _, rowID, input, key in
                try await server.write(.hide(rowID: rowID, input), key)
                var response = server.rowUpdate.value
                response.row.id = rowID
                return response
            }
            $0.boardClient.reorder = { _, _, input, key in try await server.write(.reorder(input), key) }
            $0.boardClient.rank = { _, _, input, key in try await server.write(.rank(input), key) }
            $0.boardClient.addRow = { _, _, input, key in try await server.write(.add(input), key) }
            $0.boardClient.clockIn = { _, key in try await server.write(.clockIn, key) }
            $0.storeClient.catalog = { _ in
                server.storeDataReads.withValue { $0 += 1 }
                return APIResponse(body: server.catalog.value)
            }
            $0.storeClient.details = { _ in APIResponse(body: SampleData.storeDetails) }
            $0.storeClient.members = { _ in APIResponse(body: server.members.value) }
            $0.workRecordClient.createQuick = { _, input, key in try await server.createQuick(input, key) }
            $0.workRecordClient.undoDelete = { _, recordID, _, _ in
                server.restores.withValue { $0.append(recordID) }
                return SampleData.meiRecords[0]
            }
        } operation: {
            let context = StoreContext(membership: membership, memberships: [membership])
            return (context, BoardModel(context: context, toasts: toasts))
        }
        try await context.refreshCurrentDay()
        try await context.refreshStoreData()
        server.dayReads.setValue(0)
        server.storeDataReads.setValue(0)
        // The board's stack is on screen, as after `BoardScreen.onAppear`.
        model.isOnScreen = true
        self.model = model
        self.server = server
        self.toasts = toasts
        toastLog = ToastLog(toasts)
        self.context = context
    }

    /// A harness whose model has shown its first board.
    static func started(membership: MembershipSummary = owner, board: BoardResponse = SampleData.board) async throws -> BoardHarness {
        let harness = try await BoardHarness(membership: membership, board: board)
        await harness.model.start()
        harness.reset()
        return harness
    }

    /// Forgets the requests made so far.
    func reset() {
        server.boardReads.setValue([])
        server.applies.setValue([])
        server.dayReads.setValue(0)
        server.storeDataReads.setValue(0)
        server.writes.setValue([])
        server.keys.setValue([])
    }

    /// Waits (bounded) until `condition` holds; for work started in the background.
    func eventually(_ condition: () -> Bool) async -> Bool {
        for _ in 0 ..< 2000 {
            if condition() { return true }
            await Task.yield()
        }
        return condition()
    }

    /// Reads today's month into the shared calendar cache with `dates` marked.
    func cacheMonth(dates: [BusinessDate] = []) async throws {
        server.openWorkDates.setValue(OpenWorkDatesResponse(dates: dates))
        _ = try await context.calendar.load(storeID: context.storeID, month: Self.today)
    }

    /// Today's month in the calendar cache; nil when it was dropped.
    var cachedMonth: OpenWorkDatesResponse? {
        context.calendar.peek(storeID: context.storeID, month: Self.today)
    }

    /// The last toast shown, also after its time on screen.
    var toast: Toast? { toastLog.last }

    /// Runs the action of the last toast (撤销, 重试).
    func tapToastAction() async {
        await toast?.undo?.action()
    }

    /// Taps the button of the last toast as a finger does: `ToastCenter` runs one action at a time, and a tap during
    /// another one does nothing. The toast is shown again for the tap, since its seconds may have passed on a busy machine.
    func tapToastButton() {
        guard let toast, let button = toast.undo else { return }
        toasts.showUndo(toast.message, title: button.title, action: button.action)
        guard let shown = toasts.current else { return }
        toasts.undo(shown.id)
    }
}

/// Remembers the last toast of a `ToastCenter`. A toast leaves the screen after 2 to 5 seconds of real time, which a busy
/// machine can spend between a write and the next line of its test.
@MainActor
private final class ToastLog {
    private let center: ToastCenter
    private var seen: Toast?

    var last: Toast? { center.current ?? seen }

    init(_ center: ToastCenter) {
        self.center = center
        follow()
    }

    private func follow() {
        withObservationTracking {
            seen = center.current ?? seen
        } onChange: { [weak self] in
            Task { @MainActor in self?.follow() }
        }
    }
}

extension AppError {
    static let networkDown = AppError(kind: .network, code: AppError.Code.network)

    static func refused(_ code: String, kind: AppError.Kind = .validation, message: String = "refused") -> AppError {
        AppError(kind: kind, code: code, message: message)
    }
}

extension WorkRecord {
    /// A copy of SampleData's first record with the fields `board.test.ts` sets.
    static func sample(
        _ id: String,
        status: WorkRecordStatus = .confirmed,
        highlighted: Bool = false,
        excluded: Bool = false,
    ) -> WorkRecord {
        var record = SampleData.meiRecords[0]
        record.id = id
        record.status = status
        record.isHighlighted = highlighted
        record.isDispatchExcluded = excluded
        return record
    }
}
