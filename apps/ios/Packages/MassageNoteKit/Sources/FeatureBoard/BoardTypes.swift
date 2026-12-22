import Foundation
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings

/// The board page's sheets (tech spec 4.7). The record editor is not one: it opens full screen
/// (`BoardModel.editor`) so the chip can zoom into it, and the gift card and lost customer sheets belong to the
/// FeatureSales panels.
enum BoardSheet: Identifiable {
    /// 记一笔 for one employee.
    case quickRecord(QuickRecordModel)
    /// The month calendar behind the date button.
    case calendar
    /// 每周排工 (tech spec 9.11), also opened when ranking says the setup is missing.
    case weeklyDispatch
    /// 排序依据: why the day's order is what it is.
    case rankingExplanation

    var id: String {
        switch self {
        case let .quickRecord(model): "quick-\(model.id.uuidString)"
        case .calendar: "calendar"
        case .weeklyDispatch: "weekly-dispatch"
        case .rankingExplanation: "ranking-explanation"
        }
    }
}

/// Pages pushed on the board's `NavigationStack` (tech spec 4.7).
enum BoardRoute: Hashable {
    /// 日结 of a date (FeatureClosing).
    case closing(BusinessDate)
    /// 个人日结 of one member (FeatureEarnings).
    case memberStatement(membershipID: String, displayName: String, date: BusinessDate)
}

/// A quick record still being written (tech spec 9.5): drawn as a 正在保存… chip in its row until the write ends.
struct SavingRecord: Identifiable, Equatable {
    /// The write's idempotency key.
    var id: String
    var membershipID: String
    var businessDate: BusinessDate
    var summary: RecordSummary
    var isDispatchExcluded: Bool
    /// The write may or may not have run (tech spec 7.6): the chip offers 重试, which sends it again with the same key.
    var isUncertain = false
}

/// The newest quick submission keeps its visual identity across the saving and saved cards.
struct QuickRecordArrival {
    let id: String
    var recordID: String?
    var waitsForSheet = true
}

/// One employee row of the owner board, with everything its view shows already worked out.
struct BoardRowDisplay: Identifiable {
    var row: BoardRow
    var status: EmployeeRowStatus
    /// The chips and the 记一笔 tile, in track order (`recordTrackItems`).
    var track: [TrackItem]
    /// `leftTrackRecordCount`.
    var count: Int
    /// The 大费 / 小费 / 总收入 footer; nil when the viewer may not see this row's totals.
    var showsTotals: Bool
    /// Chips open the record. Always true here: only owners and managers see this layout.
    var recordsEnabled: Bool
    var canMoveUp: Bool
    var canMoveDown: Bool
    /// 个人日结 is offered: not for a member who left the store, whose statement the server no longer has.
    var opensStatement: Bool

    var id: String { row.id }
}

/// What the employee version of the board shows: the viewer's own row and nothing of anyone else (tech spec 9.4,
/// design doc 5.1). `EmployeeBoardView` reads only this.
struct EmployeeBoardDisplay: Equatable {
    /// The board is the current business day's.
    var isToday: Bool
    /// The day is closed, so neither 记一笔 nor 上班 is offered: the page says 已日结 in their place.
    var isDayClosed: Bool
    /// The viewer's row; nil until they are on the day's board.
    var row: BoardRow?
    var status: EmployeeRowStatus?
    /// The viewer's records, newest first.
    var records: [WorkRecord]
    /// The viewer's quick records still being written.
    var saving: [SavingRecord]
    /// 记一笔 is offered.
    var canAdd: Bool
    /// 上班 is offered instead (`canShowEmployeeClockIn`).
    var canClockIn: Bool
    /// Cards open the record (today only for employees).
    var recordsEnabled: Bool
    /// Waiting-for-payment records among `records`.
    var pendingCount: Int

    /// 我的记工 shows. Also without a row while a quick record is still being written: a manager may have taken the
    /// viewer off the board meanwhile, and its 重试 has to stay in reach.
    var showsRecords: Bool { row != nil || !records.isEmpty || !saving.isEmpty }

    /// Stands in for 我的记工 while the viewer is not on the day's board. Nil beside 上班, and on a closed today, where
    /// 已日结 already says why there is nothing to do.
    var emptyText: String? {
        guard !showsRecords, !canClockIn else { return nil }
        guard isToday else { return tr("这个营业日没有你的记工") }
        return isDayClosed ? nil : tr("你今天还没有上班")
    }
}

/// Realtime changes heard while the board's stack was off screen (tech spec 8.5: only the visible page reads), each
/// scored by `boardRefreshScope` as it arrived. On return (`BoardModel.readMissedChanges`): `.full` reads the day, the
/// board and the store data once; `.board` reads the board once unless the last board read already covers every
/// change kept; `.none` reads nothing.
struct MissedBoardChanges {
    /// Board changes kept for the cover check; past this many the return reads without checking.
    static let limit = 32

    private(set) var scope: BoardRefreshScope = .none
    private(set) var changes: [StoreChange] = []
    /// More than `limit` board changes arrived: the cover check cannot see them all.
    private(set) var overflowed = false

    mutating func add(_ change: StoreChange, scope added: BoardRefreshScope) {
        switch added {
        case .none:
            return
        case .full:
            scope = .full
        case .board:
            if scope == .none { scope = .board }
            if changes.count < Self.limit {
                changes.append(change)
            } else {
                overflowed = true
            }
        }
    }

    /// Hands the changes kept so far over and starts again.
    mutating func take() -> MissedBoardChanges {
        defer { self = MissedBoardChanges() }
        return self
    }
}
