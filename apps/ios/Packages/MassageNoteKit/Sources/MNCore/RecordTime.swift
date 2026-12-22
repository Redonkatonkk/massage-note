import Foundation

/// Why a record's start and end cannot be saved together (web `recordTimeError`). The record editor
/// shows the message; the web's Chinese text is noted on each case.
public enum RecordTimeProblem: Equatable, Sendable {
    /// 请选择有效的开始时间
    case missingStart
    /// 开始和结束时间必须在同一天，请调整开始时间或项目时长
    case differentDays
    /// 结束时间不能早于开始时间，请调整开始时间或项目时长
    case endBeforeStart
}

/// Record-editor time rules, ported from `apps/web/lib/record-time.ts`. A record's start and end are
/// edited as store-local `LocalDateTime` values and converted with `StoreTime.instant` when saved.
public extension StoreTime {
    /// Nil when `start` and `end` can be saved: a start is required, the end is optional, and both must
    /// fall on the same date with the end not before the start (web `recordTimeError`).
    static func recordTimeProblem(start: LocalDateTime?, end: LocalDateTime?) -> RecordTimeProblem? {
        guard let start else { return .missingStart }
        guard let end else { return nil }
        if start.date != end.date { return .differentDays }
        if end < start { return .endBeforeStart }
        return nil
    }

    /// Keeps an end the user already has; otherwise fills it from the service and add-on minutes on the
    /// start's date. Nil when there is no end and no duration (web `automaticRecordEnd`).
    static func automaticRecordEnd(
        start: LocalDateTime?,
        end: LocalDateTime?,
        durationMinutes: Int,
        timeZone: TimeZone,
    ) throws(StoreTimeError) -> LocalDateTime? {
        if let end { return end }
        guard let start, durationMinutes > 0 else { return nil }
        return try sameDayRecordTimeAfterDuration(start, durationMinutes: durationMinutes, timeZone: timeZone)
    }

    /// The store-local time `durationMinutes` of real time after `reference` (negative goes back),
    /// always measured from `reference` so repeated duration changes never accumulate
    /// (web `recordTimeAfterDuration`).
    static func recordTimeAfterDuration(
        _ reference: LocalDateTime,
        durationMinutes: Int,
        timeZone: TimeZone,
    ) throws(StoreTimeError) -> LocalDateTime {
        let start = try instant(reference, in: timeZone)
        return local(start.addingTimeInterval(TimeInterval(durationMinutes * 60)), in: timeZone)
    }

    /// Like `recordTimeAfterDuration` but keeps `reference`'s date, even across midnight: the clock
    /// moves, the chosen service date does not (web `sameDayRecordTimeAfterDuration`). An end that
    /// wraps past midnight then fails `recordTimeProblem` with `.endBeforeStart`.
    static func sameDayRecordTimeAfterDuration(
        _ reference: LocalDateTime,
        durationMinutes: Int,
        timeZone: TimeZone,
    ) throws(StoreTimeError) -> LocalDateTime {
        let adjusted = try recordTimeAfterDuration(reference, durationMinutes: durationMinutes, timeZone: timeZone)
        return LocalDateTime(date: reference.date, time: adjusted.time)
    }
}
