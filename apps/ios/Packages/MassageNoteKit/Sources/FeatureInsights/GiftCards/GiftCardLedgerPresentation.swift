import Foundation
import MNCore
import MNModels
import MNStrings

/// A row of the physical-card group: a recorded sale, or uses of a card number without a recorded sale.
nonisolated enum PhysicalCard: Identifiable, Equatable, Sendable {
    case sale(GiftCardLedgerSale)
    case legacy(GiftCardLedgerResponse.LegacyUsage)

    var serialNumber: String {
        switch self {
        case let .sale(sale): sale.serialNumber
        case let .legacy(card): card.serialNumber
        }
    }

    var id: String {
        switch self {
        case let .sale(sale): sale.id
        case let .legacy(card): "legacy-\(card.serialNumber)"
        }
    }

    var usageRecords: [GiftCardUsageRecord] {
        switch self {
        case let .sale(sale): sale.usageRecords
        case let .legacy(card): card.usageRecords
        }
    }
}

/// One card, sale or use, formatted for the page.
nonisolated struct GiftCardDisplay: Identifiable, Equatable, Sendable {
    let id: String
    /// `#1042`, `用户名 alice`.
    let title: String
    /// `售出日 2026年12月18日 · 售出人 Mei Lin`, `未登记销售 · 老卡使用记录`, `2 次购买`.
    let subtitle: String
    /// The amount collected, with cents; nil when there is no sale.
    let amount: String?
    /// `面值 $100.00`.
    let amountCaption: String?
    /// Discount and payment lines of a sale.
    let details: [String]
    /// An online account's purchases.
    let purchases: [GiftCardPurchaseLine]
    let usages: [GiftCardUsageLine]
}

/// One purchase of an online account.
nonisolated struct GiftCardPurchaseLine: Identifiable, Equatable, Sendable {
    let id: String
    /// `2026年12月18日 · Mei Lin`.
    let title: String
    /// `面值 $100.00 · 刷卡 $100.00`.
    let detail: String
    let amount: String
}

/// One work record paid with the card.
nonisolated struct GiftCardUsageLine: Identifiable, Equatable, Sendable {
    let id: String
    /// `2026-12-18 15:42 · Anna Chen`.
    let title: String
    /// `大费 $110.00 · 小费 $20.00`.
    let detail: String
    /// `合计 $130.00`.
    let total: String
}

/// The ledger as the page shows it (web `gift-card-ledger.tsx`). Formatting and ordering only: the web's summed
/// totals (`售出总额`, `已登记使用`, per-account `实收`) are not shown, because tech spec 4.6 allows no such sums.
nonisolated enum GiftCardLedgerPresentation {
    /// Physical cards: sales not marked online plus card numbers used without a recorded sale, in numeric serial
    /// order (web `gift-card-ledger.tsx:20-23`, `localeCompare(…, { numeric: true, sensitivity: "base" })`). Equal
    /// serials keep their order, sales first.
    static func physicalCards(_ ledger: GiftCardLedgerResponse) -> [PhysicalCard] {
        let rows = ledger.sales.filter { $0.sale.isOnline != true }.map(PhysicalCard.sale)
            + ledger.legacyUsages.map(PhysicalCard.legacy)
        return rows.enumerated()
            .sorted { lhs, rhs in
                switch compareSerials(lhs.element.serialNumber, rhs.element.serialNumber) {
                case .orderedAscending: true
                case .orderedDescending: false
                case .orderedSame: lhs.offset < rhs.offset
                }
            }
            .map(\.element)
    }

    /// Numbers inside serials compare by value (`999` before `1001`), letters ignore case and accents.
    static func compareSerials(_ lhs: String, _ rhs: String) -> ComparisonResult {
        lhs.compare(rhs, options: [.numeric, .caseInsensitive, .diacriticInsensitive, .widthInsensitive])
    }

    /// Online sales and uses by username, in the server's order.
    static func onlineAccounts(_ ledger: GiftCardLedgerResponse) -> [OnlineGiftCardAccount] {
        ledger.onlineAccounts ?? []
    }

    /// `已售礼物卡`: the number of recorded sales, physical and online.
    static func soldCount(_ ledger: GiftCardLedgerResponse) -> Int {
        ledger.sales.count
    }

    /// `下一张序列号`, or `自动号码已用完` when the server has none left.
    static func nextSerial(_ ledger: GiftCardLedgerResponse) -> String {
        ledger.nextSerialNumber.isEmpty ? tr("自动号码已用完") : ledger.nextSerialNumber
    }

    static func display(_ card: PhysicalCard) -> GiftCardDisplay {
        switch card {
        case let .sale(item):
            let sale = item.sale
            return GiftCardDisplay(
                id: card.id,
                title: "#\(sale.serialNumber)",
                subtitle: tr("售出日 %@ · 售出人 %@", InsightsFormat.fullDate(sale.businessDate), sale.operator.displayName),
                amount: Money.usdPrecise(sale.amountCents),
                amountCaption: tr("面值 %@", Money.usdPrecise(sale.faceValueCents)),
                details: [discount(sale).map { tr("折扣 %@", $0) }, tr("付款方式 %@", payment(cash: sale.cashCents, card: sale.cardCents))]
                    .compactMap(\.self),
                purchases: [],
                usages: item.usageRecords.map(usage),
            )
        case let .legacy(legacy):
            return GiftCardDisplay(
                id: card.id,
                title: "#\(legacy.serialNumber)",
                subtitle: tr("未登记销售 · 老卡使用记录"),
                amount: nil,
                amountCaption: nil,
                details: [],
                purchases: [],
                usages: legacy.usageRecords.map(usage),
            )
        }
    }

    static func display(_ account: OnlineGiftCardAccount) -> GiftCardDisplay {
        GiftCardDisplay(
            id: "online-\(account.username)",
            title: tr("用户名 %@", account.username),
            subtitle: account.sales.isEmpty ? tr("未登记销售") : tr("%d 次购买", account.sales.count),
            amount: nil,
            amountCaption: nil,
            details: [],
            purchases: account.sales.map { sale in
                let parts = [
                    tr("面值 %@", Money.usdPrecise(sale.faceValueCents)),
                    discount(sale),
                    payment(cash: sale.cashCents, card: sale.cardCents),
                ]
                return GiftCardPurchaseLine(
                    id: sale.id,
                    title: "\(InsightsFormat.fullDate(sale.businessDate)) · \(sale.operator.displayName)",
                    detail: parts.compactMap(\.self).joined(separator: " · "),
                    amount: Money.usdPrecise(sale.amountCents),
                )
            },
            usages: account.usageRecords.map(usage),
        )
    }

    /// `9.00% · -$9.00`; nil without a discount (web `saleCells`).
    static func discount(_ sale: GiftCardSale) -> String? {
        guard sale.discountCents > 0 else { return nil }
        return "\(InsightsFormat.discountRate(sale.discountRateBps)) · -\(Money.usdPrecise(sale.discountCents))"
    }

    /// `现金 $10.00 + 刷卡 $90.00`, or `—` when nothing was collected (web `paymentMethod`).
    static func payment(cash: Cents, card: Cents) -> String {
        let parts = [
            cash > 0 ? tr("现金 %@", Money.usdPrecise(cash)) : nil,
            card > 0 ? tr("刷卡 %@", Money.usdPrecise(card)) : nil,
        ].compactMap(\.self)
        return parts.isEmpty ? InsightsFormat.missing : parts.joined(separator: " + ")
    }

    static func usage(_ record: GiftCardUsageRecord) -> GiftCardUsageLine {
        let title: String
        if let usedAt = record.usedAt,
           let identifier = record.storeTimezoneSnapshot,
           let timeZone = TimeZone(identifier: identifier)
        {
            let local = StoreTime.local(usedAt, in: timeZone)
            title = "\(local.date.rawValue) \(local.time.rawValue) · \(record.employee.displayName)"
        } else {
            title = "\(InsightsFormat.fullDate(record.businessDate)) · \(record.employee.displayName) · \(tr("付款时间未记录"))"
        }
        return GiftCardUsageLine(
            id: record.id,
            title: title,
            detail: tr("大费 %@ · 小费 %@", Money.usdPrecise(record.serviceCents), Money.usdPrecise(record.tipCents)),
            total: tr("合计 %@", Money.usdPrecise(record.amountCents)),
        )
    }

    /// A ledger of the right shape for the first-load skeleton: three sold cards and nothing online.
    static var placeholder: GiftCardLedgerResponse {
        let date = BusinessDate(year: 2026, month: 1, day: 1)
        let seller = GiftCardSale.Operator(id: "placeholder", displayName: "Placeholder", role: .employee, status: "ACTIVE")
        let sales = (1 ... 3).map { index in
            GiftCardLedgerSale(sale: GiftCardSale(
                id: "placeholder-\(index)",
                businessDate: date,
                serialNumber: "100\(index)",
                faceValueCents: 10000,
                discountThresholdCents: 0,
                discountRateBps: 0,
                discountCents: 0,
                cashCents: 0,
                cardCents: 10000,
                amountCents: 10000,
                operatorMembershipId: "placeholder",
                operator: seller,
                version: 1,
                createdAt: Date(timeIntervalSince1970: 0),
                updatedAt: Date(timeIntervalSince1970: 0),
            ))
        }
        return GiftCardLedgerResponse(onlineAccounts: [], nextSerialNumber: "1004", sales: sales)
    }
}
