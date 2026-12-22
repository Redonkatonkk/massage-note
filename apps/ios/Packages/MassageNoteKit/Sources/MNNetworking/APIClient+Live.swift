import Alamofire
import Dependencies
import Foundation

public extension APIClient {
    /// The signed-in client: sends `Authorization: Bearer` from `credentials` and renews the session once after a
    /// session 401 or ahead of expiry (tech spec 7.5). `credentials` is read at request time so the value AppFeature
    /// installs at launch is used. Reports `.sessionExpired` when a request ends `.unauthorized`.
    /// `configuration` exists for tests (custom `URLProtocol`); cookies and caching are always switched off.
    static func authenticated(
        environment: APIEnvironment,
        credentials: @escaping @Sendable () -> SessionCredentials,
        events: NetworkEvents,
        configuration: URLSessionConfiguration = .af.default,
        clock: RequestClock = .system,
    ) -> APIClient {
        client(HTTPTransport(
            environment: environment,
            configuration: configuration,
            clock: clock,
            events: events,
            authentication: SessionAuthentication(credentials: credentials, now: clock.now),
        ))
    }

    /// The client for the sign-in endpoints and the session refresh: never sends `Authorization` and never
    /// refreshes, so a refresh cannot trigger another refresh.
    static func unauthenticated(
        environment: APIEnvironment,
        events: NetworkEvents,
        configuration: URLSessionConfiguration = .af.default,
        clock: RequestClock = .system,
    ) -> APIClient {
        client(HTTPTransport(
            environment: environment,
            configuration: configuration,
            clock: clock,
            events: events,
            authentication: nil,
        ))
    }

    private static func client(_ transport: HTTPTransport) -> APIClient {
        APIClient(
            get: { path, query in try await transport.get(path, query) },
            send: { method, path, query, body, key, timeout in
                try await transport.send(method, path, query, body, key, timeout: timeout)
            },
            upload: { path, data, contentType, timeout in
                try await transport.upload(path, data, contentType, timeout: timeout)
            },
        )
    }
}

extension RequestClock {
    /// `\.date`, `\.timeZone` and `\.uuid` from the current dependencies.
    static var dependencies: RequestClock {
        @Dependency(\.date) var date
        @Dependency(\.timeZone) var timeZone
        @Dependency(\.uuid) var uuid
        let (dateGenerator, zone, uuidGenerator) = (date, timeZone, uuid)
        return RequestClock(now: { dateGenerator.now }, timeZone: { zone }, uuid: { uuidGenerator() })
    }
}

extension APIClient: DependencyKey {
    /// `\.apiClient`: the authenticated client.
    public static let liveValue: APIClient = {
        @Dependency(\.apiEnvironment) var environment
        @Dependency(\.networkEvents) var events
        return .authenticated(
            environment: environment,
            credentials: {
                @Dependency(\.sessionCredentials) var credentials
                return credentials
            },
            events: events,
            clock: .dependencies,
        )
    }()

    public static let testValue = APIClient(
        get: unimplemented("APIClient.get"),
        send: unimplemented("APIClient.send"),
        upload: unimplemented("APIClient.upload"),
    )
}

/// `\.publicAPIClient`: no `Authorization`, for `/auth/account-status`, `/auth/password`, `/auth/app-session`,
/// `/auth/app-dev-session` and the session refresh.
private enum PublicAPIClientKey: DependencyKey {
    static let liveValue: APIClient = {
        @Dependency(\.apiEnvironment) var environment
        @Dependency(\.networkEvents) var events
        return .unauthenticated(environment: environment, events: events, clock: .dependencies)
    }()

    static let testValue = APIClient(
        get: unimplemented("publicAPIClient.get"),
        send: unimplemented("publicAPIClient.send"),
        upload: unimplemented("publicAPIClient.upload"),
    )
}

public extension DependencyValues {
    /// The signed-in API client. MNAPI's endpoint clients use it.
    var apiClient: APIClient {
        get { self[APIClient.self] }
        set { self[APIClient.self] = newValue }
    }

    /// The API client without `Authorization`, for the pre-login endpoints and the session refresh.
    var publicAPIClient: APIClient {
        get { self[PublicAPIClientKey.self] }
        set { self[PublicAPIClientKey.self] = newValue }
    }
}
