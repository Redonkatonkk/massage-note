import Dependencies
import MNCore
import MNModels
import MNNetworking

/// Joining a store and the store's settings, catalog and members (tech spec 7.7 `StoreClient`). The three reads
/// keep the response headers: their `storeRevision` feeds the opening revision of the realtime channel (8.4).
public struct StoreClient: Sendable {
    /// `GET /stores/resolve-code/:code`: the store behind a six-digit store code.
    public var resolveCode: @Sendable (_ code: String) async throws -> StoreAccessTarget
    /// `POST /stores/:storeId/join-requests`: joins at once (`autoMatched`) or waits for approval.
    public var requestJoin: @Sendable (_ storeID: String, _ input: CreateJoinRequestInput, _ key: IdempotencyKey) async throws
        -> JoinStoreResponse
    /// `GET /stores/:storeId`.
    public var details: @Sendable (_ storeID: String) async throws -> APIResponse<StoreDetails>
    /// `GET /stores/:storeId/catalog`.
    public var catalog: @Sendable (_ storeID: String) async throws -> APIResponse<CatalogResponse>
    /// `GET /stores/:storeId/members`. Owners and managers only; employees build members from the board.
    public var members: @Sendable (_ storeID: String) async throws -> APIResponse<[StoreMember]>
    /// `DELETE /stores/:storeId` with `{ version, reason }`. Only the account deletion flow uses it.
    public var deleteStore: @Sendable (_ storeID: String, _ input: DeleteStoreInput, _ key: IdempotencyKey) async throws -> Void
}

extension StoreClient: DependencyKey {
    public static let liveValue: StoreClient = {
        @Dependency(\.apiClient) var api
        return StoreClient(
            resolveCode: { code in
                try await api.get("/stores/resolve-code/\(code)")
            },
            requestJoin: { storeID, input, key in
                try await api.send(.post, "/stores/\(storeID)/join-requests", body: input, idempotencyKey: key)
            },
            details: { storeID in
                try await api.getResponse("/stores/\(storeID)")
            },
            catalog: { storeID in
                try await api.getResponse("/stores/\(storeID)/catalog")
            },
            members: { storeID in
                try await api.getResponse("/stores/\(storeID)/members")
            },
            deleteStore: { storeID, input, key in
                try await api.send(.delete, "/stores/\(storeID)", body: input, idempotencyKey: key)
            },
        )
    }()

    public static let testValue = StoreClient(
        resolveCode: unimplemented("StoreClient.resolveCode"),
        requestJoin: unimplemented("StoreClient.requestJoin"),
        details: unimplemented("StoreClient.details"),
        catalog: unimplemented("StoreClient.catalog"),
        members: unimplemented("StoreClient.members"),
        deleteStore: unimplemented("StoreClient.deleteStore"),
    )
}

public extension DependencyValues {
    /// Store access, settings, catalog and member endpoints.
    var storeClient: StoreClient {
        get { self[StoreClient.self] }
        set { self[StoreClient.self] = newValue }
    }
}
