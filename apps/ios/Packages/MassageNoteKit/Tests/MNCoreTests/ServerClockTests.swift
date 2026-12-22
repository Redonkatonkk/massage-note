import Foundation
import MNCore
import Testing

/// Tech spec 9.4: now = currentDay.serverTime + time elapsed on the phone (web today-board statusNow).
@Suite("ServerClock")
struct ServerClockTests {
    @Test
    func `adds the phone's elapsed time to the server time`() throws {
        let server = try instant("2026-12-18T22:00:00Z")
        // The phone's clock is 7 minutes fast; only the elapsed 15 seconds count.
        let received = try instant("2026-12-18T22:07:00Z")
        let clock = ServerClock(serverTime: server, receivedAt: received)
        #expect(clock.now(at: received) == server)
        #expect(clock.now(at: received.addingTimeInterval(15)) == server.addingTimeInterval(15))
    }

    @Test
    func `feeds the store's clock time`() throws {
        let clock = try ServerClock(serverTime: instant("2026-12-18T22:00:00Z"), receivedAt: instant("2026-12-18T21:00:00Z"))
        let now = try clock.now(at: instant("2026-12-18T21:30:00Z"))
        #expect(try StoreTime.now(in: zone("America/New_York"), at: now).rawValue == "17:30")
    }
}
