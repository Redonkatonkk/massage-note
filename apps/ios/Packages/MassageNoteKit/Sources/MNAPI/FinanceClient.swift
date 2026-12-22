import Dependencies
import MNModels
import MNNetworking

/// Store finance reads (tech spec 7.7 `FinanceClient`, 9.8, 9.10). Employees' summaries are limited to themselves
/// by the server.
public struct FinanceClient: Sendable {
    /// `GET /stores/:storeId/finance/analytics?dateFrom&dateTo&highlightFilter` (only the parameters that are set).
    public var analytics: @Sendable (_ storeID: String, _ query: FinanceAnalyticsQuery) async throws -> FinanceAnalyticsResponse
    /// `GET /stores/:storeId/finance/summary?dateFrom&dateTo&membershipIds&paymentMethod&amountType&highlightFilter`.
    public var summary: @Sendable (_ storeID: String, _ query: FinanceQuery) async throws -> FinanceSummaryResponse
}

extension FinanceClient: DependencyKey {
    public static let liveValue: FinanceClient = {
        @Dependency(\.apiClient) var api
        return FinanceClient(
            analytics: { storeID, query in
                try await api.get("/stores/\(storeID)/finance/analytics", query: query.queryItems)
            },
            summary: { storeID, query in
                try await api.get("/stores/\(storeID)/finance/summary", query: query.queryItems)
            },
        )
    }()

    public static let testValue = FinanceClient(
        analytics: unimplemented("FinanceClient.analytics"),
        summary: unimplemented("FinanceClient.summary"),
    )
}

public extension DependencyValues {
    /// Finance analytics and summary endpoints.
    var financeClient: FinanceClient {
        get { self[FinanceClient.self] }
        set { self[FinanceClient.self] = newValue }
    }
}
