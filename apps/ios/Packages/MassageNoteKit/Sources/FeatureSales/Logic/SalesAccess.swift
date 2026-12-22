import MNCore

/// Whether a board-bottom panel shows and whether it takes writes, as the web board decides
/// (`apps/web/app/today-board.tsx:870-884`). Only hides controls: the server checks every write (tech spec 4.6) and its
/// refusal shows like any other error.
nonisolated struct SalesAccess: Equatable, Sendable {
    /// The panel is on the board.
    var isVisible: Bool
    /// Its add button shows and its rows open the edit form.
    var canEdit: Bool

    /// Gift card sales: owners and managers see every day, everyone else only the current business day. Writes stop
    /// once the day is closed; employees write only on the current day.
    static func giftCardSales(canManage: Bool, viewDate: BusinessDate, today: BusinessDate, isClosed: Bool) -> SalesAccess {
        let isToday = viewDate == today
        return SalesAccess(isVisible: canManage || isToday, canEdit: !isClosed && (isToday || canManage))
    }

    /// Lost customers: shown like gift card sales; no writes on a closed day or a day that has not started yet.
    static func lostCustomers(canManage: Bool, viewDate: BusinessDate, today: BusinessDate, isClosed: Bool) -> SalesAccess {
        let isToday = viewDate == today
        return SalesAccess(
            isVisible: canManage || isToday,
            canEdit: !isClosed && viewDate <= today && (isToday || canManage),
        )
    }
}
