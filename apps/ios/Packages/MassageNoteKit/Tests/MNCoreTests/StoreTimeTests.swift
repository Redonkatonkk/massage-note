import Foundation
import MNCore
import Testing

func zone(_ identifier: String) throws -> TimeZone {
    try #require(TimeZone(identifier: identifier))
}

func localTime(_ raw: String) throws -> LocalDateTime {
    try #require(LocalDateTime(rawValue: raw))
}

func clock(_ raw: String) throws -> ClockTime {
    try #require(ClockTime(rawValue: raw))
}

func instant(_ iso: String) throws -> Date {
    try #require(try? Date(iso, strategy: .iso8601))
}

/// Ported from `apps/web/lib/time.test.ts`.
@Suite("time.test.ts")
struct StoreTimeTests {
    /// Web case: 拒绝不存在的当地时间 2026-03-08T02:30
    @Test
    func `rejects the nonexistent local time 2026-03-08T02:30`() throws {
        let gap = try localTime("2026-03-08T02:30")
        #expect(throws: StoreTimeError.nonexistentLocalTime) {
            try StoreTime.instant(gap, in: zone("America/New_York"))
        }
    }

    /// Web case: 拒绝不存在的当地时间
    @Test(arguments: ["2026-02-30T12:00", "2026-09-08T25:00"])
    func `rejects impossible local dates`(value: String) {
        // The web rejects these in zonedLocalToIso; in Swift they cannot even be built.
        #expect(LocalDateTime(rawValue: value) == nil)
    }

    /// Web case: 按白班规则推断 1–12 点
    @Test(arguments: 1 ... 12)
    func `infers hours 1–12 by the day-shift rule`(hour: Int) {
        let expected = (9 ... 11).contains(hour) ? hour : hour % 12 + 12
        #expect(StoreTime.parseWorkTime(String(hour)) == ClockTime(hour: expected, minute: 0))
        #expect(StoreTime.parseWorkTime("\(hour):30") == ClockTime(hour: expected, minute: 30))
    }

    /// Web case: 明确时段优先
    @Test(arguments: [("9 PM", "21:00"), ("8:15 am", "08:15"), ("12 am", "00:00"), ("12 PM", "12:00"), (" 1:05pm ", "13:05")])
    func `an explicit AM or PM wins`(input: String, expected: String) {
        #expect(StoreTime.parseWorkTime(input)?.rawValue == expected)
    }

    @Test(arguments: [
        ("12:15", 10, "10:15"), ("23:15", 10, "22:15"),
        ("09:45", 8, "08:45"), ("21:45", 8, "20:45"),
        ("12:50", 11, "11:50"), ("22:50", 11, "11:50"),
        ("09:30", 12, "12:30"), ("01:15", 12, "00:15"),
        ("12:15", 6, "18:15"), ("07:30", 1, "01:30"),
    ])
    func `editing the work hour chooses its period relative to the pre-edit time`(original: String, hour: Int, expected: String) throws {
        let time = try clock(original)
        #expect(StoreTime.changingWorkHour(of: time, to: hour, relativeTo: time)?.rawValue == expected)
    }

    @Test
    func `intermediate wheel steps use the same reference and manual periods are preserved`() throws {
        let reference = try clock("23:15")
        let intermediate = try #require(StoreTime.changingWorkHour(of: reference, to: 1, relativeTo: reference))
        #expect(intermediate.rawValue == "13:15")
        #expect(StoreTime.changingWorkHour(of: intermediate, to: 10, relativeTo: reference)?.rawValue == "22:15")

        let eleven = try clock("11:50")
        let manualPM = eleven.settingPeriod(isPM: true)
        #expect(manualPM.rawValue == "23:50")
        #expect(StoreTime.changingWorkHour(of: manualPM, to: 11, relativeTo: eleven) == manualPM)
        #expect(manualPM.settingPeriod(isPM: false) == eleven)
        #expect(try clock("12:50").settingPeriod(isPM: false).rawValue == "00:50")
        #expect(StoreTime.changingWorkHour(of: eleven, to: 13, relativeTo: eleven) == nil)
    }

    /// Web case: 拒绝无效输入
    @Test(arguments: ["", "0", "13", "24:00", "1:60", "-1", "1:3", "1:300", "1:30xyz"])
    func `rejects invalid input`(input: String) {
        #expect(StoreTime.parseWorkTime(input) == nil)
    }

    /// Web case: 所有已有钟点显示后可无损解析，不按白班规则改写历史
    @Test
    func `every displayed clock time parses back unchanged`() throws {
        for hour in 0 ..< 24 {
            let time = try #require(ClockTime(hour: hour, minute: 5))
            #expect(StoreTime.parseWorkTime(time.display) == time)
        }
    }

    /// Web case: 使用店铺时区显示中午和午夜
    @Test
    func `shows noon and midnight in the store's time zone`() throws {
        let newYork = try zone("America/New_York")
        #expect(try StoreTime.display(instant("2026-09-09T16:00:00Z"), timeZone: newYork) == "12:00 PM")
        #expect(try StoreTime.display(instant("2026-09-09T04:00:00Z"), timeZone: newYork) == "12:00 AM")
        // The web's null case (未填写) is the caller's: MNCore has no translations.
    }

    /// Web case: 推断后的下午时间仍按店铺营业日转换
    @Test
    func `an inferred afternoon time converts on the store's business day`() throws {
        let time = try #require(StoreTime.parseWorkTime("8:30"))
        let date = try #require(BusinessDate(rawValue: "2026-09-09"))
        #expect(try StoreTime.iso(date: date, time: time, timeZone: zone("America/New_York")) == "2026-09-10T00:30:00.000Z")
    }

    /// Web case: 支持中英文时段和单数字分钟，正确区分正午与午夜
    @Test
    func `split fields accept Chinese and English periods and one-digit minutes`() {
        #expect(StoreTime.parseWorkTimeParts(hour: "12", minute: "0", period: "上午")?.rawValue == "00:00")
        #expect(StoreTime.parseWorkTimeParts(hour: "12", minute: "09", period: "下午")?.rawValue == "12:09")
        #expect(StoreTime.parseWorkTimeParts(hour: "1", minute: "5", period: "pm")?.rawValue == "13:05")
        #expect(StoreTime.parseWorkTimeParts(hour: "9", minute: "59", period: "am")?.rawValue == "09:59")
    }

    /// Web case: 不接受未完成或越界输入，不推断上午下午
    @Test
    func `split fields reject incomplete or out-of-range input and never infer AM or PM`() {
        let fields = [
            ("", "09", "PM"), ("1", "", "PM"), ("1", "09", ""), ("0", "09", "AM"),
            ("13", "09", "PM"), ("1", "60", "PM"), ("1", "-1", "PM"), ("a", "09", "PM"),
        ]
        for (hour, minute, period) in fields {
            #expect(StoreTime.parseWorkTimeParts(hour: hour, minute: minute, period: period) == nil, "\(hour) \(minute) \(period)")
        }
    }

    /// Web case: 晚间输入保留所选自然日期
    @Test
    func `an evening time keeps the chosen date`() throws {
        let date = try #require(BusinessDate(rawValue: "2026-09-09"))
        #expect(try StoreTime.iso(date: date, time: clock("23:30"), timeZone: zone("America/New_York")) == "2026-09-10T03:30:00.000Z")
    }
}

/// Swift-only behavior of `ClockTime`, `LocalDateTime` and the `StoreTime` helpers the web inlines.
@Suite("StoreTime helpers")
struct StoreTimeHelperTests {
    @Test
    func `clock times and local date-times parse only exact raw values`() throws {
        #expect(try clock("09:05").display == "9:05 AM")
        #expect(try clock("00:00").display == "12:00 AM")
        #expect(try clock("23:59").display == "11:59 PM")
        for raw in ["9:05", "24:00", "12:60", "12:5", "1205", " 12:05"] {
            #expect(ClockTime(rawValue: raw) == nil, "\(raw)")
        }
        #expect(ClockTime(hour: 24, minute: 0) == nil)
        #expect(try localTime("2026-12-18T17:05").rawValue == "2026-12-18T17:05")
        for raw in ["2026-12-18 17:05", "2026-12-18T17:05:00", "2026-12-18", "2026-12-18T"] {
            #expect(LocalDateTime(rawValue: raw) == nil, "\(raw)")
        }
        #expect(try localTime("2026-12-18T23:59") < localTime("2026-12-19T00:00"))
        #expect(try clock("09:59") < clock("10:00"))
    }

    @Test
    func `local splits an instant into the store's date and clock time`() throws {
        let shanghai = try zone("Asia/Shanghai")
        let value = try StoreTime.local(instant("2026-12-18T20:30:45.500Z"), in: shanghai)
        #expect(value.rawValue == "2026-12-19T04:30")
        #expect(try StoreTime.now(in: zone("America/Los_Angeles"), at: instant("2026-12-18T20:30:00Z")).rawValue == "12:30")
    }

    @Test
    func `instant and local are inverse for every quarter hour of a day with a DST change`() throws {
        let newYork = try zone("America/New_York")
        let fallBack = try #require(BusinessDate(rawValue: "2026-11-01"))
        for minutes in stride(from: 0, to: 24 * 60, by: 15) {
            let time = try #require(ClockTime(hour: minutes / 60, minute: minutes % 60))
            let local = LocalDateTime(date: fallBack, time: time)
            #expect(try StoreTime.local(StoreTime.instant(local, in: newYork), in: newYork) == local)
        }
    }

    @Test
    func `daylight-saving gaps and repeated times resolve exactly as the web's zonedLocalToIso does`() throws {
        // Expected values were printed by the web's zonedLocalToIso in Node.
        let newYork = try zone("America/New_York")
        let lordHowe = try zone("Australia/Lord_Howe")
        #expect(try StoreTime.instant(localTime("2026-11-01T01:30"), in: newYork) == instant("2026-11-01T05:30:00Z"))
        #expect(try StoreTime.instant(localTime("2026-03-08T03:00"), in: newYork) == instant("2026-03-08T07:00:00Z"))
        #expect(try StoreTime.instant(localTime("2026-04-05T01:45"), in: lordHowe) == instant("2026-04-04T15:15:00Z"))
        let lordHoweGap = try localTime("2026-10-04T02:15")
        #expect(throws: StoreTimeError.nonexistentLocalTime) { try StoreTime.instant(lordHoweGap, in: lordHowe) }
    }

    @Test
    func `displayRange follows the mockups: AM/PM once when both ends share it`() throws {
        let newYork = try zone("America/New_York")
        let fivePM = try instant("2026-12-18T22:00:00Z")
        #expect(try StoreTime.displayRange(start: fivePM, end: instant("2026-12-18T23:00:00Z"), timeZone: newYork) == "5:00–6:00 PM")
        #expect(
            try StoreTime.displayRange(start: instant("2026-12-18T16:30:00Z"), end: instant("2026-12-18T17:30:00Z"), timeZone: newYork)
                == "11:30 AM–12:30 PM",
        )
        #expect(StoreTime.displayRange(start: fivePM, end: nil, timeZone: newYork) == "5:00 PM")
    }
}

/// Ported from `packages/domain/test/zoned-time.test.ts`. The Temporal cases do not apply (Foundation has
/// one code path), `zoneOffsetMinutes` is not ported (nothing in the app needs a zone offset), and the
/// text-order cases belong to `compareText`, which the app does not use.
@Suite("zoned-time.test.ts")
struct ZonedTimeTests {
    @Test
    func `reads the same wall-clock fields as the en-CA formatter business days used before`() throws {
        let zones = [
            "America/New_York", "America/Los_Angeles", "America/Chicago", "Asia/Shanghai",
            "Europe/London", "Australia/Lord_Howe", "Asia/Kolkata", "UTC",
        ]
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
        // The first random instants Node prints for the same generator.
        #expect(Array(Self.instants[5 ..< 8]) == [1_573_209_015_938, 1_103_342_996_440, 1_486_800_272_151])
        for identifier in zones {
            let timeZone = try zone(identifier)
            formatter.timeZone = timeZone
            for milliseconds in Self.instants {
                let date = Date(timeIntervalSince1970: milliseconds / 1000)
                #expect(StoreTime.local(date, in: timeZone).rawValue == formatter.string(from: date), "\(identifier) \(date)")
            }
        }
    }

    @Test
    func `rejects unknown zones`() {
        // The web throws RangeError from zonedParts; in Swift an unknown zone never becomes a TimeZone.
        #expect(TimeZone(identifier: "Mars/Olympus") == nil)
    }

    /// The web's DST boundaries plus 300 instants from 1990 to 2040, drawn with the same generator
    /// (JavaScript doubles, so the same sequence).
    static let instants: [Double] = {
        var seed = 7.0
        func random() -> Double {
            seed = (seed * 1_103_515_245 + 12345).truncatingRemainder(dividingBy: 2_147_483_648)
            return seed / 2_147_483_648
        }
        let from = 631_152_000_000.0 // Date.UTC(1990, 0, 1)
        let until = 2_208_988_800_000.0 // Date.UTC(2040, 0, 1)
        let boundaries = [
            1_772_953_199_999.0, // 2026-03-08T06:59:59.999Z
            1_772_953_200_000.0, // 2026-03-08T07:00:00Z
            1_793_512_740_000.0, // 2026-11-01T05:59:00Z
            1_793_512_800_000.0, // 2026-11-01T06:00:00Z
            1_797_569_999_999.0, // 2026-12-18T04:59:59.999Z
        ]
        return boundaries + (0 ..< 300).map { _ in (from + random() * (until - from)).rounded(.down) }
    }()
}
