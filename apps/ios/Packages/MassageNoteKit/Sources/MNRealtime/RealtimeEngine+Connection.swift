import Foundation
import MNCore

/// Opening, reading and losing the socket (tech spec 8.1–8.3).
extension RealtimeEngine {
    /// Opens a socket when the channel runs, the device is online and no socket or reconnect is pending.
    func connect() {
        guard mode == .running, online, connection == nil, let storeID else { return }
        reconnect?.cancel()
        reconnect = nil
        connectionCount += 1
        let id = connectionCount
        let request = RealtimeRequest(
            storeID: storeID,
            revision: revision,
            environment: environment,
            now: date.now,
            timeZone: timeZone,
        )
        let (credentials, transport) = (credentials, transport)
        let task = Task { [weak self] in
            let token = await credentials.currentToken()
            guard !Task.isCancelled else { return }
            let socket = transport.connect(request.urlRequest(token: token))
            guard await self?.attach(socket, to: id) == true else {
                socket.close(code: RealtimeCloseCode.normal)
                return
            }
            while true {
                let event = await socket.receive()
                guard let engine = self else { return }
                await engine.receive(event, from: id)
                if event.endsConnection { return }
            }
        }
        connection = Connection(id: id, askedRevision: revision, task: task)
        armWatchdog()
        startFallback()
        publishStatus()
    }

    func attach(_ socket: any RealtimeConnection, to id: Int) -> Bool {
        guard connection?.id == id else { return false }
        connection?.socket = socket
        return true
    }

    func receive(_ event: RealtimeTransportEvent, from id: Int) {
        guard connection?.id == id else { return }
        switch event {
        case let .text(text):
            frameReceived(RealtimeFrame(text: text))
        case let .closed(code):
            // 1001 is the server's five-minute session check.
            connectionDropped(reconnectAtOnce: code == RealtimeCloseCode.goingAway)
        case .failed:
            connectionDropped(reconnectAtOnce: false)
        case let .upgradeRejected(status):
            upgradeRejected(status: status)
        }
    }

    /// Table 8.2. The first frame of every socket decides whether anything was missed: only `store.synced` with the
    /// revision the socket asked with means nothing changed; anything else is one full read. Every frame proves the
    /// socket and resets the backoff.
    func frameReceived(_ frame: RealtimeFrame) {
        guard let current = connection else { return }
        if frame == .sessionEnded {
            halt(.sessionEnded, readsFallback: true)
            return
        }
        let first = !current.healthy
        connection?.healthy = true
        attempt = 0
        tokenRefreshed = false
        degraded = false
        lossNoted = false
        fallback?.cancel()
        fallback = nil
        armWatchdog()
        if first {
            startPinging()
            openWindow()
        }
        switch frame {
        case .pong, .unknown:
            if first { enqueue(.full) }
        case let .synced(value):
            let matches = value != nil && value == current.askedRevision
            record(value)
            if !matches { enqueue(.full) }
        case let .resync(value):
            record(value)
            enqueue(.full)
        case let .entity(type, businessDate, value):
            record(value)
            enqueue(first ? .full : .entity(type: type, businessDate: businessDate, revision: value))
        case .unreadable:
            enqueue(.full)
        case .sessionEnded:
            break
        }
        publishStatus()
    }

    func record(_ value: Int?) {
        if let value { revision = value }
    }

    /// A close, a network error or a silent socket. `reconnectAtOnce` (1001, silence) applies only to a socket that
    /// had answered; one that never did gets the backoff, so a server that keeps failing cannot cause a tight loop.
    func connectionDropped(reconnectAtOnce: Bool) {
        let answered = connection?.healthy == true
        closeConnection()
        connectionLost()
        if reconnectAtOnce, answered {
            connect()
        } else {
            scheduleBackoff()
        }
        publishStatus()
    }

    /// Table 8.3, upgrade statuses.
    func upgradeRejected(status: Int) {
        closeConnection()
        switch status {
        case 401 where !tokenRefreshed:
            tokenRefreshed = true
            connectionLost()
            let credentials = credentials
            reconnect = Task { [weak self] in
                do {
                    _ = try await credentials.refresh()
                    await self?.reconnectDue()
                } catch {
                    await self?.sessionRefreshFailed(AppError(error))
                }
            }
        case 403:
            halt(.accessForbidden, readsFallback: true)
        case 426:
            halt(.upgradeRequired, readsFallback: false)
        case 401, 429, 503:
            connectionLost()
            scheduleBackoff()
        default:
            degraded = true
            connectionLost()
            scheduleReconnect(after: RealtimeTiming.degradedRetry)
        }
        publishStatus()
    }

    func sessionRefreshFailed(_ error: AppError) {
        guard !Task.isCancelled else { return }
        reconnect = nil
        if error.kind == .unauthorized {
            halt(.sessionEnded, readsFallback: true)
        } else {
            scheduleBackoff()
            publishStatus()
        }
    }

    /// The first loss since the last healthy socket reads everything once when the revision is unknown (a reconnect
    /// cannot confirm anything); every loss keeps the 30-second fallback running until a socket is healthy again.
    func connectionLost() {
        if !lossNoted {
            lossNoted = true
            if revision == nil { enqueue(.full) }
        }
        startFallback()
    }

    func scheduleBackoff() {
        let delay = RealtimeTiming.backoff(attempt: attempt)
        attempt += 1
        scheduleReconnect(after: delay)
    }

    func scheduleReconnect(after delay: Duration) {
        reconnect?.cancel()
        reconnect = runAfter(delay, on: clock) { [weak self] in await self?.reconnectDue() }
    }

    func reconnectDue() {
        guard !Task.isCancelled else { return }
        reconnect = nil
        connect()
    }

    /// No socket until the next `start`. `readsFallback` keeps the 30-second full reads (403, `session.ended`).
    func halt(_ event: RealtimeEvent, readsFallback: Bool) {
        closeConnection()
        reconnect?.cancel()
        reconnect = nil
        mode = .halted(readsFallback: readsFallback)
        if readsFallback, online {
            startFallback()
        } else {
            fallback?.cancel()
            fallback = nil
        }
        events.send(event)
        publishStatus()
    }

    func closeConnection() {
        guard let current = connection else { return }
        connection = nil
        current.ping?.cancel()
        current.task.cancel()
        current.socket?.close(code: RealtimeCloseCode.normal)
        watchdog?.cancel()
        watchdog = nil
    }

    func startPinging() {
        guard let socket = connection?.socket else { return }
        connection?.ping = runEvery(RealtimeTiming.pingInterval, on: clock) { await socket.send("ping") }
    }

    func armWatchdog() {
        watchdog?.cancel()
        watchdog = runAfter(RealtimeTiming.silenceLimit, on: clock) { [weak self] in await self?.silenceExceeded() }
    }

    func silenceExceeded() {
        guard !Task.isCancelled, connection != nil else { return }
        connectionDropped(reconnectAtOnce: true)
    }
}
