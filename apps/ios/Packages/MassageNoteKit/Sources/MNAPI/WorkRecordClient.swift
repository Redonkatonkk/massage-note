import Dependencies
import MNCore
import MNModels
import MNNetworking

/// Work records: create, read, change, delete and undo (tech spec 7.7 `WorkRecordClient`). Every write returns the
/// record as the server saved it; changes and deletes send the record's `version`.
public struct WorkRecordClient: Sendable {
    /// `POST /stores/:storeId/work-records`: the quick record (and placeholders).
    public var createQuick: @Sendable (_ storeID: String, _ input: CreateWorkRecordInput, _ key: IdempotencyKey) async throws
        -> WorkRecord
    /// `POST /stores/:storeId/work-records/detailed`: `{ create, details, payment?, handoffSplit? }`.
    public var createDetailed: @Sendable (_ storeID: String, _ input: CreateDetailedWorkRecordInput, _ key: IdempotencyKey) async throws
        -> WorkRecord
    /// `GET /stores/:storeId/work-records/:recordId`.
    public var get: @Sendable (_ storeID: String, _ recordID: String) async throws -> WorkRecord
    /// `PATCH /stores/:storeId/work-records/:recordId`: only the changed fields and `version`.
    public var patch: @Sendable (_ storeID: String, _ recordID: String, _ input: UpdateWorkRecordInput, _ key: IdempotencyKey) async throws
        -> WorkRecord
    /// `POST /stores/:storeId/work-records/:recordId/save`: `{ details, payment, handoffSplit? }`.
    public var save: @Sendable (_ storeID: String, _ recordID: String, _ input: SaveWorkRecordInput, _ key: IdempotencyKey) async throws
        -> WorkRecord
    /// `DELETE /stores/:storeId/work-records/:recordId`. Keep the returned `version` for `undoDelete`.
    public var delete: @Sendable (_ storeID: String, _ recordID: String, _ input: DeleteWorkRecordInput, _ key: IdempotencyKey) async throws
        -> WorkRecord
    /// `POST /stores/:storeId/work-records/:recordId/restore` with `{ version, undoDelete: true }`.
    public var undoDelete: @Sendable (
        _ storeID: String,
        _ recordID: String,
        _ input: RestoreWorkRecordInput,
        _ key: IdempotencyKey,
    ) async throws -> WorkRecord
}

extension WorkRecordClient: DependencyKey {
    public static let liveValue: WorkRecordClient = {
        @Dependency(\.apiClient) var api
        return WorkRecordClient(
            createQuick: { storeID, input, key in
                try await api.send(.post, "/stores/\(storeID)/work-records", body: input, idempotencyKey: key)
            },
            createDetailed: { storeID, input, key in
                try await api.send(.post, "/stores/\(storeID)/work-records/detailed", body: input, idempotencyKey: key)
            },
            get: { storeID, recordID in
                try await api.get("/stores/\(storeID)/work-records/\(recordID)")
            },
            patch: { storeID, recordID, input, key in
                try await api.send(.patch, "/stores/\(storeID)/work-records/\(recordID)", body: input, idempotencyKey: key)
            },
            save: { storeID, recordID, input, key in
                try await api.send(.post, "/stores/\(storeID)/work-records/\(recordID)/save", body: input, idempotencyKey: key)
            },
            delete: { storeID, recordID, input, key in
                try await api.send(.delete, "/stores/\(storeID)/work-records/\(recordID)", body: input, idempotencyKey: key)
            },
            undoDelete: { storeID, recordID, input, key in
                try await api.send(.post, "/stores/\(storeID)/work-records/\(recordID)/restore", body: input, idempotencyKey: key)
            },
        )
    }()

    public static let testValue = WorkRecordClient(
        createQuick: unimplemented("WorkRecordClient.createQuick"),
        createDetailed: unimplemented("WorkRecordClient.createDetailed"),
        get: unimplemented("WorkRecordClient.get"),
        patch: unimplemented("WorkRecordClient.patch"),
        save: unimplemented("WorkRecordClient.save"),
        delete: unimplemented("WorkRecordClient.delete"),
        undoDelete: unimplemented("WorkRecordClient.undoDelete"),
    )
}

public extension DependencyValues {
    /// Work record endpoints.
    var workRecordClient: WorkRecordClient {
        get { self[WorkRecordClient.self] }
        set { self[WorkRecordClient.self] = newValue }
    }
}
