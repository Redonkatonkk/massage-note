import Foundation
import MNCore
import MNModels
import MNStrings

/// What the closing page borrows from the board the caller already shows (`ClosingView(date:board:)`): one line per
/// record for the warning rows, and the cash drawer for the cash panel. Nothing here is read for the page.
struct ClosingBoardContext: Equatable {
    /// `Mei Lin · 5:00 PM 大身体` by record id.
    let recordLines: [String: String]
    /// The drawer balance, when the store keeps one.
    var cashBalance: CashBalance?

    /// Nil when `board` is of another day.
    init?(board: BoardResponse, date: BusinessDate, timeZone: TimeZone) {
        guard board.businessDate == date else { return nil }
        var lines: [String: String] = [:]
        for row in board.rows {
            for record in row.workRecords {
                lines[record.id] = Self.line(record, employee: row.membership.displayName, timeZone: timeZone)
            }
        }
        recordLines = lines
        cashBalance = board.statistics.cashBalance.flatMap { $0.enabled ? $0 : nil }
    }

    init(recordLines: [String: String], cashBalance: CashBalance?) {
        self.recordLines = recordLines
        self.cashBalance = cashBalance
    }

    /// Employee, start time and service (the record chip's service name).
    static func line(_ record: WorkRecord, employee: String, timeZone: TimeZone) -> String {
        let service = record.serviceSnapshot.map { $0.isCustom ? $0.shortName : MNStrings.catalogName($0.shortName) }
            ?? tr("待选项目")
        return "\(employee) · \(StoreTime.display(record.startAt, timeZone: timeZone)) \(service)"
    }
}
