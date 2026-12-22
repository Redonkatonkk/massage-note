import os

/// The app's loggers (`os.Logger`, tech spec 3.2), one per area under the bundle ID's subsystem.
///
/// Never log request or response bodies, session or Firebase tokens, phone numbers, names or amounts.
/// Network logs carry only method, path, status, duration and `X-Request-Id` (tech spec 7.3).
/// Interpolated values are private in release logs unless marked `privacy: .public`; mark only
/// values from that list.
public enum Log {
    public static let subsystem = "com.waltonjin.massagenote"

    /// HTTP requests (MNNetworking).
    public static let network = Logger(subsystem: subsystem, category: "network")
    /// WebSocket connection, reconnects and change notices (MNRealtime).
    public static let realtime = Logger(subsystem: subsystem, category: "realtime")
    /// Sign-in, keychain and session refresh (MNAuth).
    public static let auth = Logger(subsystem: subsystem, category: "auth")
    /// Page and model events (feature modules).
    public static let ui = Logger(subsystem: subsystem, category: "ui")
    /// Launch, phase changes and store switching (AppFeature).
    public static let app = Logger(subsystem: subsystem, category: "app")
}
