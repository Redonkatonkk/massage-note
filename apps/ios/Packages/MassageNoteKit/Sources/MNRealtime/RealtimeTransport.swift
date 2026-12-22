import Foundation

/// The socket layer under the realtime engine (tech spec 8.5). `WebSocketTransport` is the only live
/// implementation; a server-sent-events transport for the NAS fallback would be a second one.
protocol RealtimeTransport: Sendable {
    /// Starts connecting with `request` (URL and headers complete) and returns the connection at once.
    func connect(_ request: URLRequest) -> any RealtimeConnection
}

/// One connection. The engine calls `receive()` in a loop until an event ends the connection.
protocol RealtimeConnection: Sendable {
    /// The next event. `.closed`, `.upgradeRejected` and `.failed` end the connection.
    func receive() async -> RealtimeTransportEvent
    /// Sends a text frame. A failure shows up as the next `receive()` result.
    func send(_ text: String) async
    /// Closes the connection with a WebSocket close code. Closing twice does nothing.
    func close(code: Int)
}

/// What a connection reports.
enum RealtimeTransportEvent: Sendable, Equatable {
    /// A text frame from the server.
    case text(String)
    /// The server closed the socket with this close code.
    case closed(code: Int)
    /// The upgrade request was answered with this HTTP status instead of 101.
    case upgradeRejected(status: Int)
    /// The connection failed without a close code or HTTP status (network error).
    case failed

    /// Whether the connection is over after this event.
    var endsConnection: Bool {
        if case .text = self { return false }
        return true
    }
}

/// WebSocket close codes the engine uses or reacts to.
enum RealtimeCloseCode {
    /// Sent by the app whenever it closes a socket.
    static let normal = 1000
    /// Sent by the server every five minutes so the app verifies its session again.
    static let goingAway = 1001
}
