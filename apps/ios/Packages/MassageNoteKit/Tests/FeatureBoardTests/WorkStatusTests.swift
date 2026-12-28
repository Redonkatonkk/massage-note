@testable import FeatureBoard
import Foundation
import MNCore
import MNModels
@testable import MNStrings
import MNTestSupport
import Testing

/// Port of apps/web/lib/work-status.test.ts ("今日员工工作状态"), case by case, plus the row header status of
/// today-board.tsx:704-714 (`employeeRowStatus`) and the rank button title (`dailyRankingActionLabel`).
struct WorkStatusTests {
    private static let now = iso("2026-08-11T16:00:00Z")

    private static func iso(_ text: String) -> Date {
        (try? Date(text, strategy: .iso8601)) ?? .distantPast
    }

    private func record(_ id: String, _ start: String, _ end: String?, _ status: WorkRecordStatus = .pendingPayment) -> WorkRecord {
        var record = WorkRecord.sample(id, status: status)
        record.startAt = Self.iso(start)
        record.endAt = end.map(Self.iso)
        return record
    }

    @Test func `a placeholder without an end time does not mean the employee is working`() {
        #expect(activeWorkRecord([record("placeholder", "2026-08-11T15:00:00Z", nil, .placeholder)], now: Self.now) == nil)
    }

    @Test func `no record covering now means available`() {
        let records = [
            record("past", "2026-08-11T14:00:00Z", "2026-08-11T15:00:00Z"),
            record("future", "2026-08-11T17:00:00Z", "2026-08-11T18:00:00Z"),
        ]
        #expect(activeWorkRecord(records, now: Self.now) == nil)
    }

    @Test func `two pending records at once return the one ending last`() {
        let records = [
            record("early", "2026-08-11T15:30:00Z", "2026-08-11T16:30:00Z"),
            record("late", "2026-08-11T15:45:00Z", "2026-08-11T17:00:00Z"),
        ]
        #expect(activeWorkRecord(records, now: Self.now)?.id == "late")
    }

    @Test func `prepayment keeps the employee working until the end time`() {
        let records = [record("confirmed", "2026-08-11T15:30:00Z", "2026-08-11T17:00:00Z", .confirmed)]
        #expect(activeWorkRecord(records, now: Self.now)?.id == "confirmed")
        #expect(activeWorkRecord(records, now: Self.iso("2026-08-11T17:00:00Z")) == nil)
    }

    @Test func `with mixed payment statuses the record ending last gives the end time`() {
        let records = [
            record("confirmed-late", "2026-08-11T15:30:00Z", "2026-08-11T18:00:00Z", .confirmed),
            record("pending", "2026-08-11T15:45:00Z", "2026-08-11T16:30:00Z"),
        ]
        #expect(activeWorkRecord(records, now: Self.now)?.id == "confirmed-late")
    }

    @Test func `available at the end time; without an end time still working`() {
        #expect(activeWorkRecord([record("ended", "2026-08-11T15:00:00Z", "2026-08-11T16:00:00Z")], now: Self.now) == nil)
        var open = record("open", "2026-08-11T15:00:00Z", nil, .confirmed)
        #expect(activeWorkRecord([open], now: Self.now)?.id == "open")
        open.deletedAt = Self.now
        #expect(activeWorkRecord([open], now: Self.now) == nil)
    }

    // MARK: Row header (today-board.tsx:704-714)

    private let zone = TimeZone(identifier: SampleData.timezone) ?? .gmt

    private func status(
        _ row: BoardRow,
        today: Bool = true,
        future: Bool = false,
        closed: Bool = false,
        now: Date = SampleData.serverTime,
    ) -> EmployeeRowStatus {
        MNStrings.$languageOverride.withValue(.chinese) {
            employeeRowStatus(
                row,
                day: BoardDayState(isCurrent: today, isFuture: future, isClosed: closed),
                now: now,
                timeZone: zone,
            )
        }
    }

    @Test func `a pending record in progress shows its expected end on the store clock`() {
        // Mei's 大身体 60 runs 5:00–6:00 PM in New York.
        let row = SampleData.board.rows[0]
        let working = status(row, now: SampleData.meiRecords[3].startAt.addingTimeInterval(600))
        #expect(working == EmployeeRowStatus(kind: .working, text: "上工中 · 预计 6:00 PM", issues: nil))
        #expect(working.dot == .busy)
        var open = row
        open.workRecords[3].status = .confirmed
        #expect(status(open, now: SampleData.meiRecords[3].startAt.addingTimeInterval(600)) == working)
        open.workRecords[3].endAt = nil
        #expect(status(open, now: SampleData.meiRecords[3].startAt.addingTimeInterval(600)).text == "上工中 · 未定")
    }

    @Test func `on shift and free is available; other days, closed days and finished shifts are off`() {
        let row = SampleData.board.rows[0]
        #expect(status(row) == EmployeeRowStatus(kind: .available, text: "空闲", issues: nil))
        #expect(status(row).dot == .idle)
        #expect(status(row, today: false) == EmployeeRowStatus(kind: .off, text: "已下班", issues: nil))
        #expect(status(row, today: false, future: true).text == "未上班")
        #expect(status(row, closed: true).kind == .off)
        var clockedOut = row
        clockedOut.shifts[0].clockOutAt = SampleData.serverTime
        #expect(status(clockedOut).text == "已下班")
        var settled = row
        settled.cashSettled = true
        #expect(status(settled) == EmployeeRowStatus(kind: .off, text: "已结", issues: nil))
        #expect(status(settled).dot == .closed)
    }

    @Test func `a payment mismatch or unsettled cash on a closed day is an issue`() {
        var row = SampleData.board.rows[0]
        row.workRecords[0].paymentDifferenceCents = -500
        let mismatch = status(row)
        #expect(mismatch.kind == .issue && mismatch.issues == "金额异常")
        #expect(mismatch.dot == .issue("金额异常"))
        row.cashUnsettled = true
        #expect(status(row).issues == "金额异常")
        #expect(status(row, closed: true).issues == "金额异常 · 现金未结")
        #expect(status(row, closed: true).text == "已下班")
    }

    @Test func `the rank button names the day it ranks`() {
        MNStrings.$languageOverride.withValue(.chinese) {
            #expect(dailyRankingActionLabel(rankedAt: nil, isCurrentBusinessDay: true) == "生成今日顺序")
            #expect(dailyRankingActionLabel(rankedAt: SampleData.serverTime, isCurrentBusinessDay: true) == "重新生成今日顺序")
            #expect(dailyRankingActionLabel(rankedAt: nil, isCurrentBusinessDay: false) == "生成所选日期顺序")
            #expect(dailyRankingActionLabel(rankedAt: SampleData.serverTime, isCurrentBusinessDay: false) == "重新生成顺序")
        }
    }
}
