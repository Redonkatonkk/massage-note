import MNCore
import MNModels

/// One member's day as the statement shows it (tech spec 9.8): the member preview of `date`.
nonisolated struct DayStatement: Equatable, Sendable {
    /// The day that was asked for; the page compares it with the date on screen before applying a read.
    var date: BusinessDate
    var preview: EmployeeClosingPreview

    var cash: CashHandoff { CashHandoff(preview) }
    var pendingCount: Int { StatementFigures.pendingCount(preview.records) }
    var sourceRows: [SourceRow] { StatementFigures.sourceRows(preview) }
    var records: [EmployeeClosingRecord] { StatementFigures.orderedRecords(preview.records) }
    var handoffs: [HandoffEarning] { StatementFigures.handoffs(preview) }

    /// Whether the cash line shows: never on the owner's statement, whose service income is only for the books
    /// (tech spec 9.8, design doc 5.4).
    var showsCashDue: Bool { preview.employee.role != .owner }
}
