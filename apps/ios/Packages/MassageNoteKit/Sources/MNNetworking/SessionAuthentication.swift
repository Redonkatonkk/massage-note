import Alamofire
import Foundation
import Synchronization

/// Adds `Authorization: Bearer` to the authenticated client's requests and renews the session through
/// `SessionCredentials.refresh` with Alamofire's `AuthenticationInterceptor` (tech spec 7.5): before a request when
/// the session expires within 48 hours, and once after a 401 that rejects the session, after which the request is
/// sent again unchanged (same `Idempotency-Key`). Concurrent 401s share one refresh.
final class SessionAuthentication: Sendable {
    let interceptor: SingleRetryAuthentication
    private let credentials: @Sendable () -> SessionCredentials
    private let retired: RetiredTokens
    private let now: @Sendable () -> Date

    init(credentials: @escaping @Sendable () -> SessionCredentials, now: @escaping @Sendable () -> Date) {
        let retired = RetiredTokens()
        self.credentials = credentials
        self.retired = retired
        self.now = now
        interceptor = SingleRetryAuthentication(
            AuthenticationInterceptor(authenticator: SessionAuthenticator(credentials: credentials, retired: retired, now: now)),
        )
    }

    /// Brings the interceptor's credential in line with the stored session before each request, so sign-in and
    /// sign-out take effect at once. A token the interceptor already refreshed away from is a read that raced the
    /// refresh and is ignored.
    func synchronize() async {
        let stored = await credentials().current()
        guard stored != interceptor.authentication.credential?.token else { return }
        if let stored, retired.contains(stored.value) { return }
        interceptor.authentication.credential = stored.map { SessionCredential(token: $0, now: now) }
    }
}

/// Tokens a successful refresh replaced. They can never become valid again.
final class RetiredTokens: Sendable {
    private let tokens = Mutex<Set<String>>([])

    func retire(_ token: String) {
        _ = tokens.withLock { $0.insert(token) }
    }

    func contains(_ token: String) -> Bool {
        tokens.withLock { $0.contains(token) }
    }
}

/// The interceptor's credential: the token and when to renew it.
struct SessionCredential: AuthenticationCredential, Sendable {
    /// Renew this long before `expiresAt` (tech spec 7.5).
    static let refreshMargin: TimeInterval = 48 * 60 * 60

    let token: BearerToken
    let now: @Sendable () -> Date

    var requiresRefresh: Bool {
        guard let expiresAt = token.expiresAt else { return false }
        return expiresAt.timeIntervalSince(now()) < Self.refreshMargin
    }
}

/// The `Authenticator` behind `AuthenticationInterceptor`.
final class SessionAuthenticator: Authenticator {
    private let credentials: @Sendable () -> SessionCredentials
    private let retired: RetiredTokens
    private let now: @Sendable () -> Date

    init(credentials: @escaping @Sendable () -> SessionCredentials, retired: RetiredTokens, now: @escaping @Sendable () -> Date) {
        self.credentials = credentials
        self.retired = retired
        self.now = now
    }

    func apply(_ credential: SessionCredential, to urlRequest: inout URLRequest) {
        urlRequest.setValue(StandardHeaders.bearer(credential.token.value), forHTTPHeaderField: StandardHeaders.authorization)
    }

    func refresh(
        _ credential: SessionCredential,
        for _: Session,
        completion: @escaping @Sendable (Result<SessionCredential, any Error>) -> Void,
    ) {
        let credentials = credentials()
        let (retired, now) = (retired, now)
        Task {
            do {
                let token = try await credentials.refresh()
                if token != credential.token.value { retired.retire(credential.token.value) }
                let stored = await credentials.current()
                let expiresAt = stored?.value == token ? stored?.expiresAt : nil
                completion(.success(SessionCredential(token: BearerToken(value: token, expiresAt: expiresAt), now: now)))
            } catch {
                completion(.failure(error))
            }
        }
    }

    /// Only a 401 that rejects the session triggers a refresh; a 401 for a wrong current password does not.
    func didRequest(_: URLRequest, with response: HTTPURLResponse, failDueToAuthenticationError error: any Error) -> Bool {
        let failure = error.asAFError?.underlyingError as? HTTPStatusFailure
        return APIErrorMapping.rejectsSession(status: response.statusCode, code: failure?.code)
    }

    func isRequest(_ urlRequest: URLRequest, authenticatedWith credential: SessionCredential) -> Bool {
        urlRequest.value(forHTTPHeaderField: StandardHeaders.authorization) == StandardHeaders.bearer(credential.token.value)
    }
}

/// `AuthenticationInterceptor` retries as long as refreshes succeed; this wrapper lets each request be refreshed
/// and retried at most once (tech spec 7.3: "refresh once, then resend").
final class SingleRetryAuthentication: RequestInterceptor {
    let authentication: AuthenticationInterceptor<SessionAuthenticator>

    init(_ authentication: AuthenticationInterceptor<SessionAuthenticator>) {
        self.authentication = authentication
    }

    func adapt(
        _ urlRequest: URLRequest,
        for session: Session,
        completion: @escaping @Sendable (Result<URLRequest, any Error>) -> Void,
    ) {
        authentication.adapt(urlRequest, for: session, completion: completion)
    }

    func retry(
        _ request: Request,
        for session: Session,
        dueTo error: any Error,
        completion: @escaping @Sendable (RetryResult) -> Void,
    ) {
        guard request.retryCount == 0 else {
            completion(.doNotRetry)
            return
        }
        authentication.retry(request, for: session, dueTo: error, completion: completion)
    }
}
