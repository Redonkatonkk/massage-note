import MNAPI
import MNCore
import MNModels

/// A board response with the two headers the board page uses (`BoardRead` in apps/web/lib/store-reads.ts).
public nonisolated struct BoardRead: Sendable, Hashable {
    public var board: BoardResponse
    /// `X-Massage-Store-Revision` of the response that returned `board`: every commit at or below it is on the board.
    /// Nil when the server sent none (the NAS, older Workers).
    public var revision: Int?
    /// `X-Massage-Weekly-Dispatch: settled`: applying the date's weekly dispatch now would change nothing.
    public var weeklyDispatchSettled: Bool

    public init(board: BoardResponse, revision: Int? = nil, weeklyDispatchSettled: Bool = false) {
        self.board = board
        self.revision = revision
        self.weeklyDispatchSettled = weeklyDispatchSettled
    }

    init(_ response: APIResponse<BoardResponse>) {
        self.init(board: response.body, revision: response.storeRevision, weeklyDispatchSettled: response.weeklyDispatchSettled)
    }
}

public nonisolated extension BoardClient {
    /// Reads the board of `date` (`loadBoardFor` in apps/web/lib/store-reads.ts, tech spec 9.4). With a
    /// `weeklyDispatchKey`, a board whose response is not marked `settled` is followed by `applyWeeklyDispatch` with
    /// that key, and read again when that applied something. The revision is the one of the board response returned.
    /// Make a new key for every read (`IdempotencyKey(uuid: uuid())`); pass nil when the read must not apply
    /// (`StoreReads.appliesWeeklyDispatch`).
    func readBoard(_ storeID: String, _ date: BusinessDate, weeklyDispatchKey: IdempotencyKey?) async throws -> BoardRead {
        let first = try await BoardRead(board(storeID, date))
        guard let weeklyDispatchKey, !first.weeklyDispatchSettled else { return first }
        let result = try await applyWeeklyDispatch(storeID, date, weeklyDispatchKey)
        return result.applied ? try await BoardRead(board(storeID, date)) : first
    }
}

/// The rules around the store reads (apps/web/lib/store-reads.ts and the `appliesTo` rule of
/// apps/web/app/massage-note-app.tsx), shared by `StoreContext.load()` and the board page's refreshes.
public nonisolated enum StoreReads {
    /// Whether a board read of `date` applies the weekly dispatch (`appliesTo`). Never for a date before `today`
    /// (the server leaves past boards alone); otherwise for a full read (opening, another date, a full refresh), or
    /// for a requested apply on a future date (after a board action there). `today` is nil while the current day is
    /// unknown, which always applies.
    public static func appliesWeeklyDispatch(
        date: BusinessDate,
        today: BusinessDate?,
        fullRead: Bool,
        applyRequested: Bool,
    ) -> Bool {
        guard let today else { return fullRead || applyRequested }
        if date < today { return false }
        return fullRead || (applyRequested && date > today)
    }

    /// The smallest revision, or nil when the list is empty or any is missing (`minRevision`): the store state every
    /// one of the responses includes.
    public static func minRevision(_ revisions: [Int?]) -> Int? {
        var lowest: Int?
        for revision in revisions {
            guard let revision else { return nil }
            lowest = min(lowest ?? revision, revision)
        }
        return lowest
    }
}
