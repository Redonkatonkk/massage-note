import Dependencies
import MNCore
import MNModels
import MNNetworking

/// Closing a business day and handing out cash (tech spec 7.7 `ClosingClient`, 9.8, 9.9). Writes return nothing the
/// App uses; read the preview and cash settlements again afterwards.
public struct ClosingClient: Sendable {
    /// `GET /stores/:storeId/closings/:date/preview`: totals, warnings and the active closing.
    public var preview: @Sendable (_ storeID: String, _ date: BusinessDate) async throws -> ClosingPreview
    /// `GET /stores/:storeId/closings/:date/members/:membershipId/preview`: one member's day (my earnings).
    public var memberPreview: @Sendable (_ storeID: String, _ date: BusinessDate, _ membershipID: String) async throws
        -> EmployeeClosingPreview
    /// `POST /stores/:storeId/closings/:date`.
    public var close: @Sendable (
        _ storeID: String,
        _ date: BusinessDate,
        _ input: CloseBusinessDayInput,
        _ key: IdempotencyKey,
    ) async throws
        -> Void
    /// `POST /stores/:storeId/closings/:date/cancel` with the active closing's `version`.
    public var cancel: @Sendable (
        _ storeID: String,
        _ date: BusinessDate,
        _ input: CancelBusinessDayClosingInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
    /// `GET /stores/:storeId/cash-settlements/:date`.
    public var cashSettlements: @Sendable (_ storeID: String, _ date: BusinessDate) async throws -> CashSettlementResponse
    /// `POST /stores/:storeId/cash-settlements/:date/:membershipId/settle`.
    public var settle: @Sendable (
        _ storeID: String,
        _ date: BusinessDate,
        _ membershipID: String,
        _ input: SettleCashInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
    /// `POST /stores/:storeId/cash-settlements/:date/settle-all`.
    public var settleAll: @Sendable (
        _ storeID: String,
        _ date: BusinessDate,
        _ input: SettleAllCashInput,
        _ key: IdempotencyKey,
    ) async throws
        -> Void
    /// `POST /stores/:storeId/cash-settlements/:date/:membershipId/reopen`.
    public var reopen: @Sendable (
        _ storeID: String,
        _ date: BusinessDate,
        _ membershipID: String,
        _ input: ReopenCashInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
}

extension ClosingClient: DependencyKey {
    public static let liveValue: ClosingClient = {
        @Dependency(\.apiClient) var api
        return ClosingClient(
            preview: { storeID, date in
                try await api.get("/stores/\(storeID)/closings/\(date.rawValue)/preview")
            },
            memberPreview: { storeID, date, membershipID in
                try await api.get("/stores/\(storeID)/closings/\(date.rawValue)/members/\(membershipID)/preview")
            },
            close: { storeID, date, input, key in
                try await api.send(.post, "/stores/\(storeID)/closings/\(date.rawValue)", body: input, idempotencyKey: key)
            },
            cancel: { storeID, date, input, key in
                try await api.send(.post, "/stores/\(storeID)/closings/\(date.rawValue)/cancel", body: input, idempotencyKey: key)
            },
            cashSettlements: { storeID, date in
                try await api.get("/stores/\(storeID)/cash-settlements/\(date.rawValue)")
            },
            settle: { storeID, date, membershipID, input, key in
                try await api.send(
                    .post,
                    "/stores/\(storeID)/cash-settlements/\(date.rawValue)/\(membershipID)/settle",
                    body: input,
                    idempotencyKey: key,
                )
            },
            settleAll: { storeID, date, input, key in
                try await api.send(
                    .post,
                    "/stores/\(storeID)/cash-settlements/\(date.rawValue)/settle-all",
                    body: input,
                    idempotencyKey: key,
                )
            },
            reopen: { storeID, date, membershipID, input, key in
                try await api.send(
                    .post,
                    "/stores/\(storeID)/cash-settlements/\(date.rawValue)/\(membershipID)/reopen",
                    body: input,
                    idempotencyKey: key,
                )
            },
        )
    }()

    public static let testValue = ClosingClient(
        preview: unimplemented("ClosingClient.preview"),
        memberPreview: unimplemented("ClosingClient.memberPreview"),
        close: unimplemented("ClosingClient.close"),
        cancel: unimplemented("ClosingClient.cancel"),
        cashSettlements: unimplemented("ClosingClient.cashSettlements"),
        settle: unimplemented("ClosingClient.settle"),
        settleAll: unimplemented("ClosingClient.settleAll"),
        reopen: unimplemented("ClosingClient.reopen"),
    )
}

public extension DependencyValues {
    /// Closing and cash settlement endpoints.
    var closingClient: ClosingClient {
        get { self[ClosingClient.self] }
        set { self[ClosingClient.self] = newValue }
    }
}
