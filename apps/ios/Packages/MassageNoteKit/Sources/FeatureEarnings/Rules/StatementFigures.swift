import MNCore
import MNModels
import MNSession

/// One row of the sources table (design doc 5.4): cash, card plus gift card, and the total.
nonisolated struct SourceRow: Equatable, Sendable, Identifiable {
    enum Kind: Hashable, Sendable {
        case cash
        case nonCash
        case total
    }

    var kind: Kind
    var wageCents: Cents
    var tipCents: Cents
    var todayCents: Cents
    /// Nil when the server does not send it.
    var monthToDateCents: Cents?

    var id: Kind { kind }
}

/// What a handoff split was for this member (`createEmployeeClosingTemplate` in
/// `packages/domain/src/employee-closing-template.ts:107-114`).
nonisolated enum HandoffKind: Equatable, Sendable {
    /// Another member paid this member a share.
    case received
    /// This member paid a share.
    case paid
    /// The cash drawer paid the share; shown, not counted in the income.
    case paidFromDrawer

    init(_ entry: HandoffEarning) {
        if entry.fromDrawer == true {
            self = .paidFromDrawer
        } else {
            self = entry.amountCents > 0 ? .received : .paid
        }
    }
}

/// The figures the statement shows, taken from the server's numbers (tech spec 4.6, 9.8). Only counting, ordering and
/// the per-source "today" sums below happen here; every total is a server field.
nonisolated enum StatementFigures {
    /// Records still waiting for payment: counted, never summed (tech spec 4.6).
    static func pendingCount(_ records: [EmployeeClosingRecord]) -> Int {
        records.count(where: { $0.status == .pendingPayment })
    }

    /// Records by start time, ties in server order (`employee-closing-template.ts:69-73`).
    static func orderedRecords(_ records: [EmployeeClosingRecord]) -> [EmployeeClosingRecord] {
        records.enumerated()
            .sorted { left, right in
                left.element.startAt == right.element.startAt
                    ? left.offset < right.offset
                    : left.element.startAt < right.element.startAt
            }
            .map(\.element)
    }

    /// The handoff splits the statement lists: the preview's own list, else the member totals' copy.
    static func handoffs(_ preview: EmployeeClosingPreview) -> [HandoffEarning] {
        preview.handoffEarnings ?? preview.employee.handoffEarnings ?? []
    }

    /// The net of the handoff splits that count in the member's income: drawer-paid splits do not. The server's
    /// `netHandoffEarnings` (`apps/api/src/finance/handoff-splits.ts:61-63`), which it sends as
    /// `employee.handoffNetCents`; MNModels does not decode that field yet, so the same sum is taken here.
    static func handoffNetCents(_ entries: [HandoffEarning]) -> Cents {
        entries.reduce(0) { sum, entry in entry.fromDrawer == true ? sum : sum + entry.amountCents }
    }

    /// The sources table. Wages and tips per source are the server's `…DividendCents`; each source's "today" is a
    /// display sum of its wage and tip, the cash row also with the handoff net, exactly as the web's daily snapshot
    /// table adds them (`DailySnapshotSources` in `apps/web/app/daily-snapshot-card.tsx:72-73`). The total row is the
    /// server's confirmed totals, and the month-to-date column is the server's too, through the statement's day.
    static func sourceRows(_ preview: EmployeeClosingPreview) -> [SourceRow] {
        let employee = preview.employee
        let handoffNet = handoffNetCents(handoffs(preview))
        return [
            SourceRow(
                kind: .cash,
                wageCents: employee.cashLargeFeeDividendCents,
                tipCents: employee.cashTipDividendCents,
                todayCents: employee.cashLargeFeeDividendCents + employee.cashTipDividendCents + handoffNet,
                monthToDateCents: preview.monthToDate?.cashIncomeCents,
            ),
            SourceRow(
                kind: .nonCash,
                wageCents: employee.cardLargeFeeDividendCents,
                tipCents: employee.cardTipDividendCents,
                todayCents: employee.cardLargeFeeDividendCents + employee.cardTipDividendCents,
                monthToDateCents: preview.monthToDate?.nonCashIncomeCents,
            ),
            SourceRow(
                kind: .total,
                wageCents: employee.confirmedLargeFeeWageCents,
                tipCents: employee.confirmedTipWageCents,
                todayCents: employee.confirmedIncomeCents,
                monthToDateCents: preview.monthToDate?.totalIncomeCents,
            ),
        ]
    }
}
