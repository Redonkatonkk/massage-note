import Foundation
import MNCore
import MNModels
import MNStrings

/// What a confirm card needs besides the preview to write it for a person: the store's names, the records its ids
/// stand for, the store's clock and its current business day.
nonisolated struct PreviewContext: Equatable, Sendable {
    var names = PreviewNames()
    var references = PreviewReferences.unread
    var timeZone: TimeZone
    var today: BusinessDate
    /// Set when the card is on an employee's phone.
    var employee: PreviewEmployee?
}

/// The employee a card is shown to. An employee sees nothing of another member (tech spec 9.4): a card says that it is
/// about a coworker, not about whom, when or how much. The one exception is who receives a `接手分成`
/// (`PreviewNames.recipients`).
nonisolated struct PreviewEmployee: Equatable, Sendable {
    var membershipID: String
    var displayName: String

    func isCoworker(_ membershipID: String) -> Bool {
        membershipID.lowercased() != self.membershipID.lowercased()
    }
}

/// The names behind the ids of a preview, from the members and the catalog the store page already read.
nonisolated struct PreviewNames: Equatable, Sendable {
    var members: [String: String] = [:]
    /// Everybody by their own name, an employee's coworkers too, only for who receives a `接手分成`: whoever confirms it
    /// must see who gets the money, as in the record editor (tech spec 9.4).
    var recipients: [String: String] = [:]
    /// Services, add-ons and discounts, translated as the App shows them everywhere.
    var items: [String: String] = [:]
    /// `60 分钟 $50.00`, with the option's own label when it has one.
    var priceOptions: [String: String] = [:]

    init() {}

    /// For an `employee` every coworker is `同事`. Their own name comes from their membership: `members` holds the board's
    /// rows then, and somebody who has not clocked in has none.
    init(members: [StoreMember], catalog: CatalogResponse, employee: PreviewEmployee? = nil) {
        for member in members {
            recipients[member.id.lowercased()] = member.displayName
            self.members[member.id.lowercased()] = employee == nil ? member.displayName : tr("同事")
        }
        if let employee { self.members[employee.membershipID.lowercased()] = employee.displayName }
        for item in catalog.serviceItems {
            items[item.id.lowercased()] = MNStrings.catalogName(item.fullName)
            for option in item.priceOptions { priceOptions[option.id.lowercased()] = Self.text(option) }
        }
        for item in catalog.addonItems { items[item.id.lowercased()] = MNStrings.catalogName(item.name) }
        for item in catalog.discountItems { items[item.id.lowercased()] = MNStrings.catalogName(item.name) }
    }

    /// The server's own wording of a price option, so a card reads the same with and without `priceOptions`.
    private static func text(_ option: ServicePriceOption) -> String {
        let price = tr("%d 分钟", option.durationMinutes) + " " + Money.usdPrecise(option.priceCents)
        guard let label = option.priceOptionLabel, !label.isEmpty else { return price }
        return price + " · " + label
    }
}

/// The records a preview names only by id (a work record to delete, a gift card sale to correct). The card reads
/// them once while it waits for an answer.
nonisolated enum PreviewReferences: Equatable, Sendable {
    /// Not looked up: the card was answered or expired before anybody saw it here.
    case unread
    case reading
    /// The text of each id that was found; the others could not be read or have no page in the App.
    case read([String: String])
    /// Only the current day could be searched and the record is not in it: it is of another day, or gone.
    case absentToday
}

/// The read that finds the records of one preview.
nonisolated enum PreviewReferenceRequest: Equatable, Sendable {
    case workRecord(id: String)
    case giftCardSale(id: String)
    case lostCustomer(id: String, date: BusinessDate)
    /// Board rows are ids of their own; the board of that day knows whose they are.
    case boardRows(date: BusinessDate)

    /// Nil when the preview names no such record, or one the App has no page for (an expense, a payroll entry).
    init?(_ preview: AssistantPreview, today: BusinessDate) {
        guard let payload = preview.payload else { return nil }
        func field(_ key: String) -> String? {
            payload.params[key] ?? payload.data[key]?.stringValue
        }
        let date = field("businessDate").flatMap(BusinessDate.init(rawValue:)) ?? today
        if let id = field("recordId") {
            self = .workRecord(id: id)
        } else if let id = field("saleId") {
            self = .giftCardSale(id: id)
        } else if preview.operation.hasPrefix("lost_customer_"), let id = field("id") {
            self = .lostCustomer(id: id, date: date)
        } else if field("rowId") != nil || payload.data["rowIds"] != nil {
            self = .boardRows(date: date)
        } else {
            return nil
        }
    }
}

/// One line that tells a record from the others of its kind: who, when, what and how much.
nonisolated enum PreviewReferenceText {
    static func workRecord(_ record: WorkRecord, context: PreviewContext) -> String {
        if isCoworker(record.employeeMembershipId, in: context) { return tr("同事的记工") }
        let service = record.serviceSnapshot.map {
            MNStrings.catalogName($0.name) + " " + tr("%d 分钟", $0.durationMinutes)
        }
        return joined([
            context.names.members[record.employeeMembershipId.lowercased()] ?? tr("未知成员"),
            StoreActionText.day(record.businessDate, today: context.today) + " "
                + StoreTime.displayRange(start: record.startAt, end: record.endAt, timeZone: context.timeZone),
            service,
            record.status == .placeholder ? tr("占位") : Money.usdPrecise(record.discountedFeePerformanceCents),
        ])
    }

    static func giftCardSale(_ sale: GiftCardSale, context: PreviewContext) -> String {
        if isCoworker(sale.operatorMembershipId, in: context) { return tr("同事卖的礼物卡") }
        return joined([
            sale.serialNumber,
            StoreActionText.day(sale.businessDate, today: context.today),
            Money.usdPrecise(sale.faceValueCents),
            sale.operator.displayName,
        ])
    }

    static func lostCustomer(_ record: LostCustomer, context: PreviewContext) -> String {
        joined([
            StoreActionText.day(record.businessDate, today: context.today) + " "
                + (ClockTime(rawValue: record.occurredTime)?.display ?? record.occurredTime),
            tr("%d 位", record.customerCount),
            record.note,
        ])
    }

    /// Whose row of the board it is.
    static func boardRow(_ row: BoardRow, context: PreviewContext) -> String {
        isCoworker(row.membershipId, in: context) ? tr("同事") : row.membership.displayName
    }

    private static func isCoworker(_ membershipID: String, in context: PreviewContext) -> Bool {
        context.employee?.isCoworker(membershipID) ?? false
    }

    private static func joined(_ parts: [String?]) -> String {
        parts.compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")
    }
}
