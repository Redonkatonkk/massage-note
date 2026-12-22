import CoreGraphics
import MNCore
import MNModels

// Port of apps/web/lib/board.ts (tech spec 9.4): how a board row's records are laid out and counted, and who
// sees what. Pure functions; BoardRulesTests translates every case of apps/web/lib/board.test.ts.

/// One slot of a row's chip track: a record, or the 记一笔 tile.
enum TrackItem: Equatable, Identifiable {
    case record(WorkRecord, arrivalID: String? = nil)
    case saving(SavingRecord)
    case add

    var id: String {
        switch self {
        case let .record(record, arrivalID): arrivalID ?? record.id
        case let .saving(saving): saving.id
        case .add: "add"
        }
    }

    var record: WorkRecord? {
        if case let .record(record, _) = self { return record }
        return nil
    }

    var isDispatchExcluded: Bool {
        switch self {
        case let .record(record, _): record.isDispatchExcluded
        case let .saving(saving): saving.isDispatchExcluded
        case .add: false
        }
    }

    var isHighlighted: Bool {
        switch self {
        case let .record(record, _): record.isHighlighted
        case let .saving(saving): saving.summary.isHighlighted
        case .add: false
        }
    }
}

/// Counted records lead in start order. To the right of 记一笔, highlighted cards precede other excluded cards.
func recordTrackItems(
    _ records: [WorkRecord],
    canAdd: Bool,
    saving: [SavingRecord] = [],
    arrival: QuickRecordArrival? = nil,
) -> [TrackItem] {
    let cards = boardRecordItems(records.reversed(), saving: saving, arrival: arrival)
    let counted = cards.filter { !$0.isDispatchExcluded }.reversed()
    let excluded = cards.filter(\.isDispatchExcluded)
    return Array(counted)
        + (canAdd ? [.add] : [])
        + excluded.filter(\.isHighlighted)
        + excluded.filter { !$0.isHighlighted }
}

/// A pending quick card and its response use the same slot and sort key in either layout.
func boardRecordItems(
    _ records: some Sequence<WorkRecord>,
    saving: [SavingRecord],
    arrival: QuickRecordArrival?,
) -> [TrackItem] {
    let pending = saving.reversed().map { (start: $0.summary.start, item: TrackItem.saving($0)) }
    let confirmed = records.map { record in
        let arrivalID = arrival?.recordID == record.id ? arrival?.id : nil
        return (start: record.startAt, item: TrackItem.record(record, arrivalID: arrivalID))
    }
    return (pending + confirmed).sorted { $0.start > $1.start }.map(\.item)
}

/// The slot a row's track scrolls to, nil to stay where it is (`followRecordTrackEnd`,
/// apps/web/lib/record-track-scroll.ts): 记一笔 stays in view after every change of the cards, unless the viewer has
/// scrolled the row away from it by hand (`isBackAtAddTile`).
///
/// `arrivalID` is an own quick record that just took its slot, which moves the row in any case. A new last dispatch card
/// sits directly left of 记一笔, so 记一笔 shows both; any other card (an earlier start, or an excluded one on the far
/// side) is brought into view itself.
func trackScrollTarget(_ track: [TrackItem], arrivalID: String? = nil, positionedByUser: Bool) -> String? {
    let add = track.firstIndex(of: .add)
    if let arrivalID {
        guard let card = track.firstIndex(where: { $0.id == arrivalID }) else { return nil }
        return card + 1 == add ? TrackItem.add.id : arrivalID
    }
    return add == nil || positionedByUser ? nil : TrackItem.add.id
}

/// Whether a scroll by hand ended with the whole 记一笔 tile in view, so the row follows it again. `tile` is its extent in
/// the track's content, `visible` the part of the content on screen. Like the web, up to 2 points off still count. The
/// web asks for the exact resting place; with excluded cards to its right that is in the middle of the row, where a
/// finger does not land on the point.
func isBackAtAddTile(_ tile: ClosedRange<CGFloat>, visible: ClosedRange<CGFloat>) -> Bool {
    tile.lowerBound >= visible.lowerBound - 2 && tile.upperBound <= visible.upperBound + 2
}

/// Records that are real services, placeholders left out (`serviceRecordCount`).
func serviceRecordCount(_ records: [WorkRecord]) -> Int {
    records.count { $0.status != .placeholder }
}

/// The row badge counts every dispatch record, placeholders included (`leftTrackRecordCount`).
func leftTrackRecordCount(_ records: [WorkRecord]) -> Int {
    records.count { !$0.isDispatchExcluded }
}

/// Keeps the first row of each member, in order (`deduplicateMembershipRows`): a realtime race can return a
/// member twice.
func deduplicateMembershipRows(_ rows: [BoardRow]) -> [BoardRow] {
    var seen = Set<String>()
    return rows.filter { seen.insert($0.membershipId).inserted }
}

/// Whether an employee gets 上班 (`canShowEmployeeClockIn`): a service provider on today's open board without a
/// row of their own.
func canShowEmployeeClockIn(
    role: StoreRole,
    isServiceProvider: Bool,
    isCurrentBusinessDay: Bool,
    isClosed: Bool,
    hasOwnRow: Bool,
) -> Bool {
    role == .employee && isServiceProvider && isCurrentBusinessDay && !isClosed && !hasOwnRow
}

/// Whether the viewer may see a row's totals (`canViewEmployeeTotals`): owners and managers always, employees
/// only on their own row. A role the App does not know counts as an employee.
func canViewEmployeeTotals(role: StoreRole, viewerMembershipID: String, rowMembershipID: String) -> Bool {
    role.canManage || viewerMembershipID == rowMembershipID
}

/// The discount mark of a chip: `off5` for $5 (`discountBadgeText`).
func discountBadgeText(_ cents: Cents) -> String {
    "off" + Money.wholeDollars(cents)
}

/// How a record's collected payment shows (`RecordPaymentDisplay`).
enum RecordPaymentDisplay: Equatable {
    /// Waiting for payment.
    case pending
    /// Confirmed with nothing collected.
    case zero
    /// Confirmed: the non-zero parts, card first, then cash, then gift card.
    case paid([PaymentPart])

    enum Method: Equatable {
        case card, cash, giftCard
    }

    struct PaymentPart: Equatable {
        var method: Method
        var cents: Cents
    }
}

/// `recordPaymentDisplay`: a pending record shows nothing collected; a confirmed one lists its non-zero parts.
func recordPaymentDisplay(
    status: WorkRecordStatus,
    cashCents: Cents?,
    cardCents: Cents?,
    giftCardCents: Cents?,
) -> RecordPaymentDisplay {
    if status == .pendingPayment { return .pending }
    let parts = [
        RecordPaymentDisplay.PaymentPart(method: .card, cents: cardCents ?? 0),
        RecordPaymentDisplay.PaymentPart(method: .cash, cents: cashCents ?? 0),
        RecordPaymentDisplay.PaymentPart(method: .giftCard, cents: giftCardCents ?? 0),
    ].filter { $0.cents > 0 }
    return parts.isEmpty ? .zero : .paid(parts)
}

/// A payment amount on a chip: whole dollars without `$` (`compactPaymentAmount`).
func compactPaymentAmount(_ cents: Cents) -> String {
    Money.wholeDollars(cents)
}

/// A confirmed record whose payment differs from what was due (`hasConfirmedPaymentMismatch`,
/// apps/web/lib/record-payment.ts).
func hasConfirmedPaymentMismatch(status: WorkRecordStatus, paymentDifferenceCents: Cents?) -> Bool {
    guard status == .confirmed, let paymentDifferenceCents else { return false }
    return paymentDifferenceCents != 0
}

/// The price buttons of a service (`activeServicePriceGroups`, apps/web/lib/service-price-option.ts): sorted by
/// duration, then price, and grouped by duration, so several prices of one duration sit side by side.
func activeServicePriceGroups(_ options: [ServicePriceOption]) -> [[ServicePriceOption]] {
    let sorted = options.sorted { ($0.durationMinutes, $0.priceCents) < ($1.durationMinutes, $1.priceCents) }
    var groups: [[ServicePriceOption]] = []
    for option in sorted {
        if let last = groups.last?.first, last.durationMinutes == option.durationMinutes {
            groups[groups.count - 1].append(option)
        } else {
            groups.append([option])
        }
    }
    return groups
}

/// The services offered by quick record (`quickServices` in today-board.tsx): enabled, not deleted, in catalog
/// order.
func quickServices(_ catalog: CatalogResponse) -> [ServiceItem] {
    catalog.serviceItems
        .filter { $0.isEnabled && $0.deletedAt == nil }
        .sorted { $0.position < $1.position }
}
