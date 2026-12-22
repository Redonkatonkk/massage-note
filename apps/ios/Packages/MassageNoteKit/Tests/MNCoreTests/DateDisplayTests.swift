import MNCore
import Testing

/// Tech spec 11.5 and the mockups' date texts.
@Suite("DateDisplay")
struct DateDisplayTests {
    @Test
    func `business dates in Chinese and English`() throws {
        let date = try businessDate("2026-12-18")
        #expect(DateDisplay.day(date, chinese: true) == "12月18日 周五")
        #expect(DateDisplay.day(date, chinese: false) == "Fri, Dec 18")
        #expect(DateDisplay.monthDay(date, chinese: true) == "12月18日")
        #expect(DateDisplay.monthDay(date, chinese: false) == "Dec 18")
        #expect(DateDisplay.month(date, chinese: true) == "2026年12月")
        #expect(DateDisplay.month(date, chinese: false) == "December 2026")
    }

    @Test
    func `the date never shifts with the phone's time zone: first and last days of the year`() throws {
        #expect(try DateDisplay.day(businessDate("2027-01-01"), chinese: false) == "Fri, Jan 1")
        #expect(try DateDisplay.day(businessDate("2026-12-31"), chinese: true) == "12月31日 周四")
    }

    @Test
    func `weekday names start on Monday, matching weekdayIndex`() throws {
        #expect(DateDisplay.weekdaySymbols(chinese: true) == ["一", "二", "三", "四", "五", "六", "日"])
        #expect(DateDisplay.weekdaySymbols(chinese: false) == ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"])
        let friday = try businessDate("2026-12-18").weekdayIndex
        #expect(DateDisplay.weekdayName(friday, chinese: true) == "周五")
        #expect(DateDisplay.weekdayName(friday, chinese: false) == "Fri")
        #expect(DateDisplay.weekdayName(6, chinese: true) == "周日")
        #expect(DateDisplay.weekdayName(7, chinese: true) == "周一")
        #expect(DateDisplay.weekdayName(-1, chinese: false) == "Sun")
    }
}
