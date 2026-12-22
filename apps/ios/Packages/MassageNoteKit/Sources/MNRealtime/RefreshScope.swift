import MNCore

// Which reads a realtime change needs on each page (tech spec 8.4). Port of `apps/web/lib/realtime-scope.ts` and of
// the board's own-write check in `apps/web/app/massage-note-app.tsx`. Every function takes a batch: pass `[change]`
// for one change. The answers combine per change (a batch's scope is its widest single scope), so checking changes
// one at a time and folding the reads with `RefreshQueue` reads the same data.

/// The server's entity types, grouped by the pages that read them.
public enum RealtimeEntityTypes {
    /// Entities the board response reads, scoped to their business date.
    static let board: Set<String> = [
        "work_record", "shift", "daily_employee_row", "daily_board", "daily_cash_settlement", "business_day_closing",
    ]
    /// Board-response entities not limited to one date: payroll ranges and the cash drawer span dates, and the next
    /// gift-card serial number is store-wide. They reload the board, not the whole page.
    static let undatedBoard: Set<String> = ["gift_card_sale", "payroll_settlement"]
    /// Earlier attendance can change the automatic order of a later board.
    static let attendance: Set<String> = ["daily_employee_row", "daily_board"]
    /// Changes before the board's date inside the cash balance's reset period change that balance.
    static let cashBalance: Set<String> = ["work_record", "business_day_closing", "daily_cash_settlement"]
    /// Entities no board, closing, cash, payroll or gift-card view reads (`realtime-scope.ts:16-20`): deliveries,
    /// share links, join requests, work-bot bindings, lost customers and expenses have their own lists.
    public static let boardIndependent: Set<String> = [
        "employee_closing_delivery", "employee_settlement_delivery", "dispatch_sms_delivery", "employee_settlement_share",
        "store_join_request", "work_bot_member_binding", "work_bot_alias", "work_bot_group_binding", "lost_customer",
        "expense_item",
    ]
    /// Entities no lost-customer list reads. `lost_customer` and `store` (a data import) are not here.
    static let lostCustomerIndependent: Set<String> = board
        .union(undatedBoard)
        .union(boardIndependent)
        .union(["service_item", "addon_item", "discount_item", "store_membership"])
        .subtracting(["lost_customer"])
}

/// What the board page reads again.
public enum BoardRefreshScope: Sendable, Equatable {
    /// Nothing on the board changed.
    case none
    /// `currentDay` and `board`.
    case board
    /// `board` plus `catalog`, `details` and `members`.
    case full
}

/// The board's reads for `changes` while it shows `viewDate` (`boardRefreshScope`). A `.full`, an empty batch or an
/// unknown entity type keeps the conservative full refresh.
public func boardRefreshScope(changes: [StoreChange], viewDate: BusinessDate, cashResetDate: BusinessDate?) -> BoardRefreshScope {
    var entities: [(type: String, date: BusinessDate?)] = []
    for change in changes {
        guard case let .entity(type, businessDate, _) = change else { return .full }
        entities.append((type, businessDate))
    }
    guard !entities.isEmpty else { return .full }
    let relevant = entities.filter { !RealtimeEntityTypes.boardIndependent.contains($0.type) }
    guard !relevant.isEmpty else { return .none }
    let known = RealtimeEntityTypes.board.union(RealtimeEntityTypes.undatedBoard)
    if relevant.contains(where: { !known.contains($0.type) }) { return .full }
    let touchesBoard = relevant.contains { entity in
        if RealtimeEntityTypes.undatedBoard.contains(entity.type) { return true }
        guard let changed = entity.date else { return true }
        if changed == viewDate { return true }
        guard changed < viewDate else { return false }
        if RealtimeEntityTypes.attendance.contains(entity.type) { return true }
        guard let cashResetDate else { return false }
        return changed >= cashResetDate && RealtimeEntityTypes.cashBalance.contains(entity.type)
    }
    return touchesBoard ? .board : .none
}

/// Whether the lost-customer list of `businessDate` must be read again (`lostCustomersNeedRefresh`): full resyncs,
/// `store` changes (a data import), unknown entities and lost-customer changes of that date or without one.
public func lostCustomersNeedRefresh(changes: [StoreChange], businessDate: BusinessDate) -> Bool {
    guard !changes.isEmpty else { return true }
    return changes.contains { change in
        guard case let .entity(type, changedDate, _) = change else { return true }
        if type == "lost_customer" { return changedDate == nil || changedDate == businessDate }
        return !RealtimeEntityTypes.lostCustomerIndependent.contains(type)
    }
}

/// Whether earnings, the personal closing and the closing page must read again: false only when every change is
/// of a `RealtimeEntityTypes.boardIndependent` type (the negation of `isBoardIndependentChange`).
public func isBoardRelated(_ changes: [StoreChange]) -> Bool {
    guard !changes.isEmpty else { return true }
    return changes.contains { change in
        guard case let .entity(type, _, _) = change else { return true }
        return !RealtimeEntityTypes.boardIndependent.contains(type)
    }
}

/// Whether the last board read already shows `changes` (`boardReadCovers`, `massage-note-app.tsx:557-568`): true only
/// when every change carries its revision and none is above the revision the board read returned. That is the usual
/// echo of this page's own save. The board page also checks that the read is of the store and date on screen, that
/// no full refresh is owed, and awaits `RefreshQueue.settled()` before asking.
public func boardReadCovers(_ changes: [StoreChange], lastBoardReadRevision: Int?) -> Bool {
    guard let lastBoardReadRevision, !changes.isEmpty else { return false }
    var highest = Int.min
    for change in changes {
        guard case let .entity(_, _, revision?) = change else { return false }
        highest = max(highest, revision)
    }
    return lastBoardReadRevision >= highest
}
