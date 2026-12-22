import Foundation
import MNCore
import MNModels

/// The HTTP client every endpoint goes through (tech spec 7.3). Paths are relative to `APIEnvironment.baseURL`
/// (`/stores/…`). MNAPI calls the generic helpers below; the raw closures exist so tests can replace them.
/// Every failure is thrown as `AppError`.
public struct APIClient: Sendable {
    public var get: @Sendable (_ path: String, _ query: [URLQueryItem]) async throws -> APIResponse<Data>
    /// A write. `query` is for the rare write that takes URL parameters (`DELETE …/previews/:pid?locale`). `timeout`
    /// is nil for the general 30 seconds (tech spec 7.3); only a request whose answer takes longer passes its own.
    public var send: @Sendable (
        _ method: HTTPVerb,
        _ path: String,
        _ query: [URLQueryItem],
        _ body: Data?,
        _ idempotencyKey: IdempotencyKey?,
        _ timeout: TimeInterval?,
    ) async throws -> APIResponse<Data>
    /// Raw bytes (recordings) with their `Content-Type`; no idempotency key (tech spec 7.7). `timeout` as in `send`.
    public var upload: @Sendable (
        _ path: String,
        _ data: Data,
        _ contentType: String,
        _ timeout: TimeInterval?,
    ) async throws -> APIResponse<Data>

    public init(
        get: @escaping @Sendable (_ path: String, _ query: [URLQueryItem]) async throws -> APIResponse<Data>,
        send: @escaping @Sendable (
            _ method: HTTPVerb,
            _ path: String,
            _ query: [URLQueryItem],
            _ body: Data?,
            _ idempotencyKey: IdempotencyKey?,
            _ timeout: TimeInterval?,
        ) async throws -> APIResponse<Data>,
        upload: @escaping @Sendable (
            _ path: String,
            _ data: Data,
            _ contentType: String,
            _ timeout: TimeInterval?,
        ) async throws -> APIResponse<Data>,
    ) {
        self.get = get
        self.send = send
        self.upload = upload
    }
}

/// `{}`, for endpoints whose body is an empty JSON object (`apply-weekly-dispatch`, `clock-in`, `select`).
public struct EmptyBody: Encodable, Sendable, Equatable {
    public init() {}
}

public extension APIClient {
    /// GET and decode the body.
    func get<T: Decodable & Sendable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        try await getResponse(path, query: query).body
    }

    /// GET and decode, keeping the response headers (store revision, weekly dispatch state).
    func getResponse<T: Decodable & Sendable>(_ path: String, query: [URLQueryItem] = []) async throws -> APIResponse<T> {
        try await get(path, query).decoded()
    }

    /// A write that returns a body. Pass the form's `IdempotencyKey`; only the pre-login endpoints pass nil.
    func send<T: Decodable & Sendable>(
        _ method: HTTPVerb,
        _ path: String,
        query: [URLQueryItem] = [],
        body: (any Encodable & Sendable)? = nil,
        idempotencyKey: IdempotencyKey?,
        timeout: TimeInterval? = nil,
    ) async throws -> T {
        try await sendResponse(method, path, query: query, body: body, idempotencyKey: idempotencyKey, timeout: timeout).body
    }

    /// A write that returns a body, keeping the response headers.
    func sendResponse<T: Decodable & Sendable>(
        _ method: HTTPVerb,
        _ path: String,
        query: [URLQueryItem] = [],
        body: (any Encodable & Sendable)? = nil,
        idempotencyKey: IdempotencyKey?,
        timeout: TimeInterval? = nil,
    ) async throws -> APIResponse<T> {
        try await send(method, path, query, Self.encode(body), idempotencyKey, timeout).decoded()
    }

    /// A write whose response body is ignored (204 or a body the caller does not need).
    func send(
        _ method: HTTPVerb,
        _ path: String,
        query: [URLQueryItem] = [],
        body: (any Encodable & Sendable)? = nil,
        idempotencyKey: IdempotencyKey?,
    ) async throws {
        _ = try await send(method, path, query, Self.encode(body), idempotencyKey, nil)
    }

    /// Uploads raw bytes and decodes the response.
    func upload<T: Decodable & Sendable>(
        _ path: String,
        data: Data,
        contentType: String,
        timeout: TimeInterval? = nil,
    ) async throws -> T {
        try await upload(path, data, contentType, timeout).decoded().body
    }

    private static func encode(_ body: (any Encodable & Sendable)?) throws -> Data? {
        guard let body else { return nil }
        do {
            return try MNJSON.encoder.encode(body)
        } catch {
            NetworkLog.encodingFailed(type(of: body))
            throw AppErrorFactory.requestNotSent()
        }
    }
}

extension APIResponse where Body == Data {
    /// Decodes the body with `MNJSON.decoder`. A body that does not match throws `RESPONSE_DECODING_FAILED`.
    func decoded<T: Decodable & Sendable>() throws -> APIResponse<T> {
        do {
            return try map { try MNJSON.decoder.decode(T.self, from: $0) }
        } catch {
            NetworkLog.decodingFailed(T.self, error: error)
            throw AppError(kind: .unknown, code: AppError.Code.decoding)
        }
    }
}
