import Foundation
import MNCore
import MNModels
import MNStrings

/// The service covering `now` that ends last (see `activeWorkRecord` in apps/web/lib/work-status.ts).
/// Payment status does not affect occupancy, and a missing end time means the service is still going.
func activeWorkRecord(_ records: [WorkRecord], now: Date) -> WorkRecord? {
    var active: WorkRecord?
    var activeEnd = Date.distantPast
    for record in records where record.startAt <= now && record.deletedAt == nil {
        guard record.status == .pendingPayment || record.status == .confirmed else { continue }
        let end = record.endAt ?? .distantFuture
        guard end > now else { continue }
        if end > activeEnd {
            active = record
            activeEnd = end
        }
    }
    return active
}

/// What a row's header says about the employee (today-board.tsx:704-714).
struct EmployeeRowStatus: Equatable {
    enum Kind: Equatable {
        /// Something needs attention; `issues` names it.
        case issue
        /// Off duty, cash settled, a closed or other day.
        case off
        /// In service.
        case working
        /// On shift and free.
        case available
    }

    var kind: Kind
    /// 已结, 未上班, 已下班, 上工中 · 预计 6:00 PM, 上工中 · 未定, or 空闲.
    var text: String
    /// 金额异常 · 现金未结, or nil.
    var issues: String?

    /// The status dot; the issue text replaces the dot's spoken label.
    var dot: StatusDotKind {
        switch kind {
        case .issue: .issue(issues ?? text)
        case .off: .closed
        case .working: .busy
        case .available: .idle
        }
    }
}

/// The four looks of `StatusDot`, kept here so the rules need no SwiftUI.
enum StatusDotKind: Equatable {
    case busy, idle, closed
    case issue(String)
}

/// Where the viewed business day stands, for the row statuses.
struct BoardDayState: Equatable {
    /// The store's current business day.
    var isCurrent: Bool
    /// A day after the current one.
    var isFuture: Bool
    /// The day is closed (日结).
    var isClosed: Bool
}

/// The header status of `row` (today-board.tsx:704-714). `now` is the server's time, refreshed every 15 seconds on
/// today's board (`BoardModel.statusNow`).
func employeeRowStatus(_ row: BoardRow, day: BoardDayState, now: Date, timeZone: TimeZone) -> EmployeeRowStatus {
    let hasClockedOut = !row.shifts.isEmpty && row.shifts.allSatisfy { $0.clockOutAt != nil }
    let cashSettled = row.cashSettled == true
    let isOffDuty = !day.isCurrent || day.isClosed || cashSettled || hasClockedOut
    let active = isOffDuty ? nil : activeWorkRecord(row.workRecords, now: now)
    let text: String = if cashSettled {
        tr("已结")
    } else if isOffDuty, day.isFuture {
        tr("未上班")
    } else if isOffDuty {
        tr("已下班")
    } else if let active {
        tr("上工中") + " · " + (active.endAt.map { tr("预计 %@", StoreTime.display($0, timeZone: timeZone)) } ?? tr("未定"))
    } else {
        tr("空闲")
    }
    var issueList: [String] = []
    if row.workRecords.contains(where: {
        hasConfirmedPaymentMismatch(status: $0.status, paymentDifferenceCents: $0.paymentDifferenceCents)
    }) {
        issueList.append(tr("金额异常"))
    }
    if day.isClosed, row.cashUnsettled == true {
        issueList.append(tr("现金未结"))
    }
    let issues = issueList.isEmpty ? nil : issueList.joined(separator: " · ")
    let kind: EmployeeRowStatus.Kind = if issues != nil {
        .issue
    } else if isOffDuty {
        .off
    } else if active != nil {
        .working
    } else {
        .available
    }
    return EmployeeRowStatus(kind: kind, text: text, issues: issues)
}

/// The rank button's title (`dailyRankingActionLabel`, apps/web/lib/daily-ranking.ts).
func dailyRankingActionLabel(rankedAt: Date?, isCurrentBusinessDay: Bool) -> String {
    if !isCurrentBusinessDay { return rankedAt == nil ? tr("生成所选日期顺序") : tr("重新生成顺序") }
    return rankedAt == nil ? tr("生成今日顺序") : tr("重新生成今日顺序")
}
