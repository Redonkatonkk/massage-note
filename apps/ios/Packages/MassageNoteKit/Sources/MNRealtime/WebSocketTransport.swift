import Foundation

/// `RealtimeTransport` over `URLSessionWebSocketTask` (tech spec 3.2, 8.1). No cookies, no cache, no `Origin`:
/// the Worker authenticates a native socket by `Authorization` alone.
struct WebSocketTransport: RealtimeTransport {
    private let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration)
    }

    func connect(_ request: URLRequest) -> any RealtimeConnection {
        let task = session.webSocketTask(with: request)
        task.resume()
        return WebSocketConnection(task: task)
    }
}

/// One `URLSessionWebSocketTask`. A failed upgrade is told apart from a closed socket by the task's HTTP response.
private struct WebSocketConnection: RealtimeConnection {
    let task: URLSessionWebSocketTask

    func receive() async -> RealtimeTransportEvent {
        do {
            switch try await task.receive() {
            case let .string(text):
                return .text(text)
            case let .data(data):
                // The room sends text only; anything else reads as an unreadable frame (a full read).
                return .text(String(bytes: data, encoding: .utf8) ?? "")
            @unknown default:
                return .failed
            }
        } catch {
            if let status = (task.response as? HTTPURLResponse)?.statusCode, status != 101 {
                return .upgradeRejected(status: status)
            }
            if task.closeCode != .invalid {
                return .closed(code: task.closeCode.rawValue)
            }
            return .failed
        }
    }

    func send(_ text: String) async {
        try? await task.send(.string(text))
    }

    func close(code: Int) {
        task.cancel(with: URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .normalClosure, reason: nil)
    }
}
