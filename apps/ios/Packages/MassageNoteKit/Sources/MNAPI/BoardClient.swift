import Dependencies
import Foundation
import MNCore
import MNModels
import MNNetworking

/// The day's board, its rows and the weekly dispatch (tech spec 7.7 `BoardClient`). `currentDay` and `board` keep
/// the response headers: the store revision (8.4) and, for the board, `X-Massage-Weekly-Dispatch: settled` (9.4).
public struct BoardClient: Sendable {
    /// `GET /stores/:storeId/business-days/current`: the business date and the server time.
    public var currentDay: @Sendable (_ storeID: String) async throws -> APIResponse<CurrentBusinessDay>
    /// `GET /stores/:storeId/business-days/open-work-dates?dateFrom&dateTo`: calendar marks, at most 63 days.
    public var openWorkDates: @Sendable (_ storeID: String, _ dateFrom: BusinessDate, _ dateTo: BusinessDate) async throws
        -> OpenWorkDatesResponse
    /// `GET /stores/:storeId/boards/:date`.
    public var board: @Sendable (_ storeID: String, _ date: BusinessDate) async throws -> APIResponse<BoardResponse>
    /// `POST /stores/:storeId/boards/:date/apply-weekly-dispatch` with `{}`. Read the board again when `applied`.
    public var applyWeeklyDispatch: @Sendable (_ storeID: String, _ date: BusinessDate, _ key: IdempotencyKey) async throws
        -> ApplyWeeklyDispatchResponse
    /// `POST /stores/:storeId/boards/:date/rows`: puts a member on the board.
    public var addRow: @Sendable (_ storeID: String, _ date: BusinessDate, _ input: AddBoardRowInput, _ key: IdempotencyKey) async throws
        -> Void
    /// `PATCH /stores/:storeId/boards/:date/rows/:rowId` with the row's `version`.
    public var setRowHidden: @Sendable (
        _ storeID: String,
        _ date: BusinessDate,
        _ rowID: String,
        _ input: UpdateBoardRowInput,
        _ key: IdempotencyKey,
    ) async throws -> UpdateBoardRowResponse
    /// `POST /stores/:storeId/boards/:date/reorder` with the board's `version` and every row id.
    public var reorder: @Sendable (_ storeID: String, _ date: BusinessDate, _ input: ReorderBoardInput, _ key: IdempotencyKey) async throws
        -> Void
    /// `POST /stores/:storeId/boards/:date/rank` with the board's `version`.
    public var rank: @Sendable (_ storeID: String, _ date: BusinessDate, _ input: RankBoardInput, _ key: IdempotencyKey) async throws
        -> Void
    /// `POST /stores/:storeId/shifts/clock-in` with `{}`: the signed-in employee starts today's shift.
    public var clockIn: @Sendable (_ storeID: String, _ key: IdempotencyKey) async throws -> Void
    /// `GET /stores/:storeId/weekly-dispatch?businessDate`.
    public var weeklyDispatch: @Sendable (_ storeID: String, _ businessDate: BusinessDate) async throws -> WeeklyDispatchConfig
    /// `PUT /stores/:storeId/weekly-dispatch`.
    public var saveWeeklyDispatch: @Sendable (_ storeID: String, _ input: UpdateWeeklyDispatchInput, _ key: IdempotencyKey) async throws
        -> Void
}

extension BoardClient: DependencyKey {
    public static let liveValue: BoardClient = {
        @Dependency(\.apiClient) var api
        return BoardClient(
            currentDay: { storeID in
                try await api.getResponse("/stores/\(storeID)/business-days/current")
            },
            openWorkDates: { storeID, dateFrom, dateTo in
                try await api.get("/stores/\(storeID)/business-days/open-work-dates", query: [
                    URLQueryItem(name: "dateFrom", value: dateFrom.rawValue),
                    URLQueryItem(name: "dateTo", value: dateTo.rawValue),
                ])
            },
            board: { storeID, date in
                try await api.getResponse("/stores/\(storeID)/boards/\(date.rawValue)")
            },
            applyWeeklyDispatch: { storeID, date, key in
                try await api.send(
                    .post,
                    "/stores/\(storeID)/boards/\(date.rawValue)/apply-weekly-dispatch",
                    body: EmptyInput(),
                    idempotencyKey: key,
                )
            },
            addRow: { storeID, date, input, key in
                try await api.send(.post, "/stores/\(storeID)/boards/\(date.rawValue)/rows", body: input, idempotencyKey: key)
            },
            setRowHidden: { storeID, date, rowID, input, key in
                try await api.send(.patch, "/stores/\(storeID)/boards/\(date.rawValue)/rows/\(rowID)", body: input, idempotencyKey: key)
            },
            reorder: { storeID, date, input, key in
                try await api.send(.post, "/stores/\(storeID)/boards/\(date.rawValue)/reorder", body: input, idempotencyKey: key)
            },
            rank: { storeID, date, input, key in
                try await api.send(.post, "/stores/\(storeID)/boards/\(date.rawValue)/rank", body: input, idempotencyKey: key)
            },
            clockIn: { storeID, key in
                try await api.send(.post, "/stores/\(storeID)/shifts/clock-in", body: EmptyInput(), idempotencyKey: key)
            },
            weeklyDispatch: { storeID, businessDate in
                try await api.get(
                    "/stores/\(storeID)/weekly-dispatch",
                    query: [URLQueryItem(name: "businessDate", value: businessDate.rawValue)],
                )
            },
            saveWeeklyDispatch: { storeID, input, key in
                try await api.send(.put, "/stores/\(storeID)/weekly-dispatch", body: input, idempotencyKey: key)
            },
        )
    }()

    public static let testValue = BoardClient(
        currentDay: unimplemented("BoardClient.currentDay"),
        openWorkDates: unimplemented("BoardClient.openWorkDates"),
        board: unimplemented("BoardClient.board"),
        applyWeeklyDispatch: unimplemented("BoardClient.applyWeeklyDispatch"),
        addRow: unimplemented("BoardClient.addRow"),
        setRowHidden: unimplemented("BoardClient.setRowHidden"),
        reorder: unimplemented("BoardClient.reorder"),
        rank: unimplemented("BoardClient.rank"),
        clockIn: unimplemented("BoardClient.clockIn"),
        weeklyDispatch: unimplemented("BoardClient.weeklyDispatch"),
        saveWeeklyDispatch: unimplemented("BoardClient.saveWeeklyDispatch"),
    )
}

public extension DependencyValues {
    /// Board, business day and weekly dispatch endpoints.
    var boardClient: BoardClient {
        get { self[BoardClient.self] }
        set { self[BoardClient.self] = newValue }
    }
}
