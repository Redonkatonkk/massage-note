import Alamofire
import Foundation
import MNCore

/// One Alamofire `Session` and the request pipeline both API clients share: build the URL request, stamp the
/// standard headers, authenticate (authenticated client only), map the response, publish events, log.
final class HTTPTransport: Sendable {
    static let readTimeout: TimeInterval = 15
    static let writeTimeout: TimeInterval = 30
    static let jsonContentType = "application/json"
    static let contentType = "Content-Type"

    private let session: Session
    private let environment: APIEnvironment
    private let clock: RequestClock
    private let events: NetworkEvents
    private let authentication: SessionAuthentication?

    init(
        environment: APIEnvironment,
        configuration: URLSessionConfiguration,
        clock: RequestClock,
        events: NetworkEvents,
        authentication: SessionAuthentication?,
    ) {
        self.environment = environment
        self.clock = clock
        self.events = events
        self.authentication = authentication
        let stamp = RequestStamp(environment: environment, clock: clock)
        let interceptor = Interceptor(
            adapters: [stamp],
            interceptors: authentication.map { [$0.interceptor] } ?? [],
        )
        session = Session(configuration: Self.harden(configuration), interceptor: interceptor)
    }

    /// A copy of `configuration` that never stores or sends cookies and never caches (tech spec 7.2).
    static func harden(_ configuration: URLSessionConfiguration) -> URLSessionConfiguration {
        let hardened = (configuration.copy() as? URLSessionConfiguration) ?? configuration
        hardened.httpCookieStorage = nil
        hardened.httpShouldSetCookies = false
        hardened.httpCookieAcceptPolicy = .never
        hardened.urlCache = nil
        hardened.requestCachePolicy = .reloadIgnoringLocalCacheData
        hardened.timeoutIntervalForRequest = writeTimeout
        return hardened
    }

    func get(_ path: String, _ query: [URLQueryItem]) async throws -> APIResponse<Data> {
        let request = try makeRequest(.get, path: path, query: query, idempotencyKey: nil)
        return try await perform(method: .get, path: path) { $0.request(request) }
    }

    func send(
        _ method: HTTPVerb,
        _ path: String,
        _ query: [URLQueryItem],
        _ body: Data?,
        _ idempotencyKey: IdempotencyKey?,
        timeout: TimeInterval? = nil,
    ) async throws -> APIResponse<Data> {
        var request = try makeRequest(method, path: path, query: query, idempotencyKey: idempotencyKey, timeout: timeout)
        if let body {
            request.httpBody = body
            request.setValue(Self.jsonContentType, forHTTPHeaderField: Self.contentType)
        }
        return try await perform(method: method, path: path) { $0.request(request) }
    }

    func upload(
        _ path: String,
        _ data: Data,
        _ contentType: String,
        timeout: TimeInterval? = nil,
    ) async throws -> APIResponse<Data> {
        var request = try makeRequest(.post, path: path, query: [], idempotencyKey: nil, timeout: timeout)
        request.setValue(contentType, forHTTPHeaderField: Self.contentType)
        return try await perform(method: .post, path: path) { $0.upload(data, with: request) }
    }

    /// The URL request shared by every attempt: URL, method, timeout, `Idempotency-Key`. The caller adds the body
    /// and `Content-Type`; the per-attempt headers come from `RequestStamp` and the authenticator. A request's own
    /// timeout wins over the session's (`harden`), so `timeout` may be longer than it.
    func makeRequest(
        _ method: HTTPVerb,
        path: String,
        query: [URLQueryItem],
        idempotencyKey: IdempotencyKey?,
        timeout: TimeInterval? = nil,
    ) throws -> URLRequest {
        guard var components = URLComponents(url: environment.baseURL.appending(path: path), resolvingAgainstBaseURL: false) else {
            throw AppErrorFactory.requestNotSent()
        }
        if !query.isEmpty {
            components.queryItems = query
            // URLComponents leaves "+" alone, which servers read as a space.
            components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        guard let url = components.url else { throw AppErrorFactory.requestNotSent() }
        var request = URLRequest(
            url: url,
            cachePolicy: .reloadIgnoringLocalCacheData,
            timeoutInterval: timeout ?? (method.isWrite ? Self.writeTimeout : Self.readTimeout),
        )
        request.httpMethod = method.rawValue
        request.httpShouldHandleCookies = false
        if let idempotencyKey { request.setValue(idempotencyKey.rawValue, forHTTPHeaderField: StandardHeaders.idempotencyKey) }
        return request
    }

    private func perform(
        method: HTTPVerb,
        path: String,
        start: (Session) -> DataRequest,
    ) async throws -> APIResponse<Data> {
        await authentication?.synchronize()
        let started = ContinuousClock.now
        let response = await start(session)
            .validate(Self.validation)
            .serializingData(automaticallyCancelling: true, emptyResponseCodes: Set(200 ..< 300))
            .response
        let result = interpret(response)
        NetworkLog.finished(
            "\(method.rawValue) \(path)",
            status: response.response?.statusCode,
            failure: result.failure?.code,
            duration: ContinuousClock.now - started,
            requestID: response.request?.value(forHTTPHeaderField: StandardHeaders.requestID),
        )
        report(result)
        return try result.get()
    }

    /// Non-2xx responses fail validation so the authenticator sees 401s; the body's `code` rides along.
    private static let validation: DataRequest.Validation = { _, response, data in
        guard !(200 ..< 300).contains(response.statusCode) else { return .success(()) }
        return .failure(HTTPStatusFailure(status: response.statusCode, code: APIErrorMapping.ErrorBody(data)?.code))
    }

    private func interpret(_ response: AFDataResponse<Data>) -> Result<APIResponse<Data>, AppError> {
        let sentRequestID = response.request?.value(forHTTPHeaderField: StandardHeaders.requestID)
        switch response.result {
        case let .success(data):
            guard let http = response.response else { return .failure(AppError(kind: .unknown, code: AppError.Code.unknown)) }
            return .success(APIResponse(body: data, headers: http))
        case let .failure(error):
            if case .responseValidationFailed = error, let http = response.response {
                return .failure(APIErrorMapping.error(
                    status: http.statusCode,
                    data: response.data,
                    requestID: http.value(forHTTPHeaderField: StandardHeaders.requestID) ?? sentRequestID,
                    now: clock.now(),
                ))
            }
            var appError = APIErrorMapping.error(from: error)
            if appError.requestID == nil { appError.requestID = sentRequestID }
            return .failure(appError)
        }
    }

    private func report(_ result: Result<APIResponse<Data>, AppError>) {
        switch result {
        case .success:
            events.publish(.requestSucceeded)
        case let .failure(error):
            switch error.kind {
            case let .servicePaused(resumesAt): events.publish(.servicePaused(resumesAt: resumesAt))
            case .upgradeRequired: events.publish(.upgradeRequired)
            case .unauthorized where authentication != nil: events.publish(.sessionExpired)
            default: break
            }
        }
    }
}

private extension Result {
    var failure: Failure? {
        if case let .failure(failure) = self { return failure }
        return nil
    }
}
