import Dependencies
import Foundation

/// Where the API lives and how this build identifies itself (tech spec 7.1, 7.2).
/// The live value reads `MNAPIBaseURL`, `MNDevAuthEnabled` and `CFBundleShortVersionString` from Info.plist.
public struct APIEnvironment: Sendable, Equatable {
    /// e.g. `https://massagenote.waltonjin.com/api/v1`
    public var baseURL: URL
    /// `CFBundleShortVersionString`, sent as `X-Massage-Note-Client: ios/<version>`.
    public var appVersion: String
    /// `CFBundleVersion`.
    public var buildNumber: String
    /// Debug builds show the local test login.
    public var devAuthEnabled: Bool

    public init(baseURL: URL, appVersion: String, buildNumber: String = "1", devAuthEnabled: Bool) {
        self.baseURL = baseURL
        self.appVersion = appVersion
        self.buildNumber = buildNumber
        self.devAuthEnabled = devAuthEnabled
    }

    /// `ios/<version>`
    public var clientHeaderValue: String { "ios/\(appVersion)" }

    /// The realtime URL for a store: `https` → `wss`, `http` → `ws`, plus `/stores/{id}/events`.
    public func realtimeURL(storeID: String, revision: Int?) -> URL {
        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) ?? URLComponents()
        components.scheme = components.scheme == "http" ? "ws" : "wss"
        components.path += "/stores/\(storeID)/events"
        if let revision { components.queryItems = [URLQueryItem(name: "revision", value: String(revision))] }
        return components.url ?? baseURL
    }

    /// The site root (base URL without `/api/v1`), for help and privacy pages.
    public var siteURL: URL {
        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) ?? URLComponents()
        components.path = ""
        return components.url ?? baseURL
    }

    public static let live: APIEnvironment = {
        let info = Bundle.main.infoDictionary ?? [:]
        let base = (info["MNAPIBaseURL"] as? String).flatMap(URL.init(string:))
            ?? URL(string: "https://massagenote.waltonjin.com/api/v1")
        return APIEnvironment(
            baseURL: base ?? URL(fileURLWithPath: "/"),
            appVersion: info["CFBundleShortVersionString"] as? String ?? "1.0.0",
            buildNumber: info["CFBundleVersion"] as? String ?? "1",
            devAuthEnabled: (info["MNDevAuthEnabled"] as? String) == "YES",
        )
    }()
}

extension APIEnvironment: DependencyKey {
    public static let liveValue = APIEnvironment.live
    public static let testValue = APIEnvironment(
        baseURL: URL(string: "https://example.test/api/v1") ?? URL(fileURLWithPath: "/"),
        appVersion: "1.0.0",
        devAuthEnabled: false,
    )
}

public extension DependencyValues {
    var apiEnvironment: APIEnvironment {
        get { self[APIEnvironment.self] }
        set { self[APIEnvironment.self] = newValue }
    }
}
