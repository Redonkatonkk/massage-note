import Foundation
import MNCore
import Testing

func businessDate(_ raw: String) throws -> BusinessDate {
    try #require(BusinessDate(rawValue: raw))
}

/// Ported from `packages/domain/test/business-day.test.ts` (`businessDateFor`). Both
/// `BusinessDate.today(in:now:)` and `StoreTime.local(_:in:).date` must agree with it.
@Suite("营业日归属")
struct BusinessDayTests {
    private func assignedDate(_ iso: String) throws -> (today: String, local: String) {
        let newYork = try zone("America/New_York")
        let moment = try instant(iso)
        return (BusinessDate.today(in: newYork, now: moment).rawValue, StoreTime.local(moment, in: newYork).date.rawValue)
    }

    /// Web case: 晚上 22 点前属于本地当前日期
    @Test
    func `before 10 PM belongs to the local date`() throws {
        #expect(try assignedDate("2026-08-05T01:59:00.000Z") == ("2026-08-04", "2026-08-04"))
    }

    /// Web case: 晚上 22 点仍属于当天
    @Test
    func `at 10 PM it is still the same day`() throws {
        #expect(try assignedDate("2026-08-05T02:00:00.000Z") == ("2026-08-04", "2026-08-04"))
    }

    /// Web case: 午夜后才属于新营业日
    @Test
    func `a new business day starts after midnight`() throws {
        #expect(try assignedDate("2026-08-05T05:00:00.000Z") == ("2026-08-05", "2026-08-05"))
    }

    /// Web case: 跨夏令时仍按店铺本地日期判断
    @Test
    func `across a DST change the store's local date decides`() throws {
        #expect(try assignedDate("2026-03-08T07:30:00.000Z") == ("2026-03-08", "2026-03-08"))
    }

    /// Web case: 拒绝无效时区
    @Test
    func `rejects an invalid time zone`() {
        // The web throws INVALID_TIMEZONE; in Swift an unknown zone never becomes a TimeZone.
        #expect(TimeZone(identifier: "Mars/Olympus") == nil)
    }

    /// Web case: 跨年时按本地午夜切换营业日
    @Test
    func `the year changes at local midnight`() throws {
        #expect(try assignedDate("2027-01-01T04:59:00Z") == ("2026-12-31", "2026-12-31"))
        #expect(try assignedDate("2027-01-01T05:00:00Z") == ("2027-01-01", "2027-01-01"))
    }
}

/// The pre-written `BusinessDate` type (tech spec 6.1).
@Suite("BusinessDate")
struct BusinessDateTests {
    @Test
    func `accepts only real dates written as YYYY-MM-DD`() throws {
        #expect(try businessDate("2028-02-29").rawValue == "2028-02-29")
        for raw in [
            "2026-02-29",
            "2026-13-01",
            "2026-00-10",
            "2026-12-32",
            "2026-1-01",
            "2026/12/18",
            "20261218",
            " 2026-12-18",
            "2026-12-1a",
        ] {
            #expect(BusinessDate(rawValue: raw) == nil, "\(raw)")
        }
    }

    @Test
    func `steps days and months on the Gregorian calendar`() throws {
        let date = try businessDate("2026-12-31")
        #expect(date.adding(days: 1).rawValue == "2027-01-01")
        #expect(date.adding(days: -365).rawValue == "2025-12-31")
        #expect(try businessDate("2026-03-08").adding(days: 1).rawValue == "2026-03-09")
        #expect(try businessDate("2026-01-31").adding(months: 1).rawValue == "2026-02-28")
        #expect(try businessDate("2028-02-10").endOfMonth.rawValue == "2028-02-29")
        #expect(date.startOfMonth.rawValue == "2026-12-01")
        #expect(date.monthKey == "2026-12")
        #expect(try businessDate("2026-12-18").days(until: businessDate("2027-01-02")) == 15)
        #expect(try businessDate("2027-01-02").days(until: businessDate("2026-12-18")) == -15)
        #expect((date.year, date.month, date.day) == (2026, 12, 31))
        #expect(BusinessDate(year: 2026, month: 2, day: 30).rawValue == "2026-03-02")
    }

    @Test
    func `weekdayIndex counts from Monday like the server`() throws {
        #expect(try businessDate("2026-12-14").weekdayIndex == 0)
        #expect(try businessDate("2026-12-18").weekdayIndex == 4)
        #expect(try businessDate("2026-12-20").weekdayIndex == 6)
    }

    @Test
    func `orders, encodes and decodes as the raw string`() throws {
        #expect(try businessDate("2026-12-09") < businessDate("2026-12-10"))
        #expect(try businessDate("2026-09-30") < businessDate("2026-10-01"))
        let data = try JSONEncoder().encode([businessDate("2026-12-18")])
        #expect(String(bytes: data, encoding: .utf8) == #"["2026-12-18"]"#)
        #expect(try JSONDecoder().decode([BusinessDate].self, from: data) == [businessDate("2026-12-18")])
        #expect(throws: DecodingError.self) { try JSONDecoder().decode([BusinessDate].self, from: Data(#"["2026-02-30"]"#.utf8)) }
    }

    @Test
    func `utcMidnight is midnight UTC of the date`() throws {
        #expect(try businessDate("2026-12-18").utcMidnight == instant("2026-12-18T00:00:00Z"))
    }
}
