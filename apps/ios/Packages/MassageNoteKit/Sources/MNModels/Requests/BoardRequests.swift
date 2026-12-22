import Foundation
import MNCore

// Ported from packages/contracts/src/board.ts. The weekly schedule itself is `WeeklyDispatchInput` (WeeklyDispatch.swift).

/// `POST …/boards/:date/rows`: puts a member on the day's board.
public struct AddBoardRowInput: Encodable, Sendable, Equatable {
    public var membershipId: String

    public init(membershipId: String) {
        self.membershipId = membershipId
    }
}

/// `PATCH …/boards/:date/rows/:rowId`: hides or shows a row; `version` is the row's.
public struct UpdateBoardRowInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var isHidden: Bool

    public init(version: Int, isHidden: Bool) {
        self.version = version
        self.isHidden = isHidden
    }
}

/// `POST …/boards/:date/reorder`: every row id in the new order; `version` is the board's.
public struct ReorderBoardInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var rowIds: [String]

    public init(version: Int, rowIds: [String]) {
        self.version = version
        self.rowIds = rowIds
    }
}

/// `POST …/boards/:date/rank`: regenerates the day's order; `version` is the board's.
public struct RankBoardInput: Encodable, Sendable, Equatable {
    public var version: Int

    public init(version: Int) {
        self.version = version
    }
}

/// `PUT /stores/:storeId/weekly-dispatch`. `businessDate`, `boardVersion` and `fullTimeOrder` go together or not at all;
/// `fullTimeOrder: .null` goes back to the automatic order.
public struct UpdateWeeklyDispatchInput: Encodable, Sendable, Equatable {
    public var version: Int
    public var schedule: WeeklyDispatchInput
    public var businessDate: BusinessDate?
    public var boardVersion: Int?
    public var fullTimeOrder: Nullable<[String]>?

    public init(
        version: Int,
        schedule: WeeklyDispatchInput,
        businessDate: BusinessDate? = nil,
        boardVersion: Int? = nil,
        fullTimeOrder: Nullable<[String]>? = nil,
    ) {
        self.version = version
        self.schedule = schedule
        self.businessDate = businessDate
        self.boardVersion = boardVersion
        self.fullTimeOrder = fullTimeOrder
    }
}
