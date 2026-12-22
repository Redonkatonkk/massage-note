import Dependencies
import Foundation
import Network

/// Whether the device has a usable network path (`NWPathMonitor`, tech spec 8.1).
public struct NetworkReachability: Sendable {
    /// Yields the current state at once, then every change, until the consumer stops.
    public var updates: @Sendable () -> AsyncStream<Bool>

    public init(updates: @escaping @Sendable () -> AsyncStream<Bool>) {
        self.updates = updates
    }

    /// Always online; for previews and tests.
    public static let alwaysOnline = NetworkReachability {
        AsyncStream { $0.yield(true) }
    }
}

extension NetworkReachability: DependencyKey {
    public static let liveValue = NetworkReachability {
        AsyncStream { continuation in
            let monitor = NWPathMonitor()
            monitor.pathUpdateHandler = { path in
                continuation.yield(path.status == .satisfied)
            }
            continuation.onTermination = { _ in monitor.cancel() }
            monitor.start(queue: DispatchQueue(label: "MNRealtime.NetworkReachability"))
        }
    }

    public static let previewValue = NetworkReachability.alwaysOnline
    public static let testValue = NetworkReachability.alwaysOnline
}

public extension DependencyValues {
    /// The device's network path, read by the realtime engine.
    var networkReachability: NetworkReachability {
        get { self[NetworkReachability.self] }
        set { self[NetworkReachability.self] = newValue }
    }
}
