import Foundation
import MNCore
import Testing

/// Ported from `apps/web/lib/record-time.test.ts`. The web's empty string is `nil` here.
@Suite("record-time.test.ts")
struct RecordTimeTests {
    @Test
    func `retains optional end time and checks restored cross-date drafts`() throws {
        #expect(try StoreTime.recordTimeProblem(start: localTime("2026-09-10T12:00"), end: nil) == nil)
        #expect(try StoreTime.recordTimeProblem(start: localTime("2026-09-10T12:00"), end: localTime("2026-09-10T13:00")) == nil)
        #expect(try StoreTime.recordTimeProblem(start: localTime("2026-09-10T12:00"), end: localTime("2026-09-11T13:00")) == .differentDays)
    }

    @Test
    func `fills a missing end from service and addon duration`() throws {
        let end = try StoreTime.automaticRecordEnd(
            start: localTime("2026-09-12T11:30"), end: nil, durationMinutes: 75, timeZone: zone("America/New_York"),
        )
        #expect(end?.rawValue == "2026-09-12T12:45")
    }

    @Test
    func `allows combined service and addon duration beyond a single item limit`() throws {
        let end = try StoreTime.automaticRecordEnd(
            start: localTime("2026-09-12T01:00"), end: nil, durationMinutes: 750, timeZone: zone("America/New_York"),
        )
        #expect(end?.rawValue == "2026-09-12T13:30")
    }

    @Test
    func `preserves existing actual end times`() throws {
        let end = try StoreTime.automaticRecordEnd(
            start: localTime("2026-09-12T11:30"), end: localTime("2026-09-12T13:00"), durationMinutes: 60,
            timeZone: zone("America/New_York"),
        )
        #expect(end?.rawValue == "2026-09-12T13:00")
    }

    @Test
    func `keeps a computed overnight end visible to same-day validation`() throws {
        let start = try localTime("2026-09-12T23:30")
        let end = try StoreTime.automaticRecordEnd(start: start, end: nil, durationMinutes: 60, timeZone: zone("America/New_York"))
        #expect(end?.rawValue == "2026-09-12T00:30")
        #expect(StoreTime.recordTimeProblem(start: start, end: end) == .endBeforeStart)
    }

    @Test
    func `calculates from the reference time each time instead of accumulating duration changes`() throws {
        let newYork = try zone("America/New_York")
        let start = try localTime("2026-09-12T17:10")
        #expect(try StoreTime.recordTimeAfterDuration(start, durationMinutes: 90, timeZone: newYork).rawValue == "2026-09-12T18:40")
        #expect(try StoreTime.recordTimeAfterDuration(start, durationMinutes: 60, timeZone: newYork).rawValue == "2026-09-12T18:10")
        #expect(try StoreTime.recordTimeAfterDuration(localTime("2026-09-12T18:40"), durationMinutes: -90, timeZone: newYork) == start)
    }

    @Test
    func `recalculates the end when an add-on duration is entered or cleared`() throws {
        let newYork = try zone("America/New_York")
        let start = try localTime("2026-09-12T11:30")
        #expect(try StoreTime.recordTimeAfterDuration(start, durationMinutes: 90, timeZone: newYork).rawValue == "2026-09-12T13:00")
        #expect(try StoreTime.recordTimeAfterDuration(start, durationMinutes: 60, timeZone: newYork).rawValue == "2026-09-12T12:30")
    }

    @Test
    func `does not move to yesterday when changing an end time from PM to AM`() throws {
        let newYork = try zone("America/New_York")
        let start = try StoreTime.sameDayRecordTimeAfterDuration(localTime("2026-09-13T00:45"), durationMinutes: -60, timeZone: newYork)
        #expect(start.rawValue == "2026-09-13T23:45")
        #expect(try StoreTime.recordTimeProblem(start: start, end: localTime("2026-09-13T00:45")) != nil)
        #expect(
            try StoreTime.sameDayRecordTimeAfterDuration(localTime("2026-09-13T12:45"), durationMinutes: -60, timeZone: newYork).rawValue
                == "2026-09-13T11:45",
        )
    }

    @Test
    func `does not move to tomorrow when changing a start time from AM to PM`() throws {
        let newYork = try zone("America/New_York")
        #expect(
            try StoreTime.sameDayRecordTimeAfterDuration(localTime("2026-09-13T23:45"), durationMinutes: 60, timeZone: newYork).rawValue
                == "2026-09-13T00:45",
        )
        #expect(
            try StoreTime.sameDayRecordTimeAfterDuration(localTime("2026-09-13T11:45"), durationMinutes: 60, timeZone: newYork).rawValue
                == "2026-09-13T12:45",
        )
    }

    @Test
    func `keeps the explicitly chosen date when service or addon duration crosses midnight`() throws {
        let end = try StoreTime.sameDayRecordTimeAfterDuration(
            localTime("2026-09-14T23:00"), durationMinutes: 90, timeZone: zone("America/New_York"),
        )
        #expect(end.rawValue == "2026-09-14T00:30")
    }

    /// Web case: 未指定时长时不虚构结束时间，明确结束时间仍保留
    @Test
    func `no duration invents no end and an explicit end stays`() throws {
        let newYork = try zone("America/New_York")
        #expect(try StoreTime
            .automaticRecordEnd(start: localTime("2026-10-26T10:00"), end: nil, durationMinutes: 0, timeZone: newYork) == nil)
        let end = try StoreTime.automaticRecordEnd(
            start: localTime("2026-10-26T10:00"), end: localTime("2026-10-26T11:00"), durationMinutes: 0, timeZone: newYork,
        )
        #expect(end?.rawValue == "2026-10-26T11:00")
    }

    @Test
    func `a missing start is a problem; an end before the start on the same day too`() throws {
        #expect(StoreTime.recordTimeProblem(start: nil, end: nil) == .missingStart)
        #expect(try StoreTime
            .recordTimeProblem(start: localTime("2026-09-10T13:00"), end: localTime("2026-09-10T12:00")) == .endBeforeStart)
        #expect(try StoreTime.automaticRecordEnd(start: nil, end: nil, durationMinutes: 60, timeZone: zone("America/New_York")) == nil)
    }

    @Test
    func `a start inside a DST gap cannot be moved by a duration`() throws {
        let gap = try localTime("2026-03-08T02:30")
        #expect(throws: StoreTimeError.nonexistentLocalTime) {
            try StoreTime.recordTimeAfterDuration(gap, durationMinutes: 60, timeZone: zone("America/New_York"))
        }
    }
}
