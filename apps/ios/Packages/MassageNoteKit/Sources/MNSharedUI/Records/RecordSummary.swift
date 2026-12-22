import Foundation
import MNCore
import MNModels
import MNStrings

/// What a record chip (`RecordChip`) and a record card (`RecordCard`) show, read straight from server fields.
/// Nothing here adds or derives money: every amount is a field of the work record (tech spec 1, 4.6).
/// Build it from a `WorkRecord`, or field by field for a record that is still being saved (quick record, 9.5).
public struct RecordSummary: Equatable, Sendable {
    /// The record's state as the chip draws it.
    public enum Status: Equatable, Sendable {
        /// `PENDING_PAYMENT`: the fee is still due.
        case pending
        /// `CONFIRMED` (and any status this build does not know): the payment is recorded.
        case confirmed
        /// `PLACEHOLDER`: holds a dispatch slot; only the time is shown.
        case placeholder
    }

    /// The service's short name, already translated; `待选项目` when the record has no service.
    public var serviceName: String
    /// The service's minutes (`serviceSnapshot.durationMinutes`).
    public var durationMinutes: Int?
    public var customerType: WorkRecordCustomerType?
    public var start: Date
    public var end: Date?
    /// The fee after discounts (`discountedFeePerformanceCents`, tech spec 9.4); for a pending record this is
    /// also the amount due. Nil when the record has no service yet.
    public var feeCents: Cents?
    /// `discountTotalCents`; a positive value adds `减 N` after the time.
    public var discountCents: Cents
    public var status: Status
    /// The collected service fee by method.
    public var collected: PaymentSplit
    /// The tip by method.
    public var tip: PaymentSplit
    /// This record's income for the employee (`employeeTotalIncomeCents`), shown on the employee's card.
    public var incomeCents: Cents?
    /// `isHighlighted`: drawn on `MNColor.accentSoft` with an `MNColor.accentLine` outline.
    public var isHighlighted: Bool
    /// A confirmed record whose collected fee differs from the fee due (web `hasConfirmedPaymentMismatch`).
    public var hasPaymentMismatch: Bool

    public init(
        serviceName: String,
        durationMinutes: Int? = nil,
        customerType: WorkRecordCustomerType? = nil,
        start: Date,
        end: Date? = nil,
        feeCents: Cents?,
        discountCents: Cents = 0,
        status: Status,
        collected: PaymentSplit = PaymentSplit(),
        tip: PaymentSplit = PaymentSplit(),
        incomeCents: Cents? = nil,
        isHighlighted: Bool = false,
        hasPaymentMismatch: Bool = false,
    ) {
        self.serviceName = serviceName
        self.durationMinutes = durationMinutes
        self.customerType = customerType
        self.start = start
        self.end = end
        self.feeCents = feeCents
        self.discountCents = discountCents
        self.status = status
        self.collected = collected
        self.tip = tip
        self.incomeCents = incomeCents
        self.isHighlighted = isHighlighted
        self.hasPaymentMismatch = hasPaymentMismatch
    }

    /// The summary of a saved record. Catalog names are translated (`MNStrings.catalogName`); custom service
    /// names stay as typed (tech spec 11.3).
    public init(_ record: WorkRecord) {
        let service = record.serviceSnapshot
        let status: Status = switch record.status {
        case .pendingPayment: .pending
        case .placeholder: .placeholder
        case .confirmed, .unknown: .confirmed
        }
        self.init(
            serviceName: service.map { $0.isCustom ? $0.shortName : MNStrings.catalogName($0.shortName) } ?? tr("待选项目"),
            durationMinutes: service?.durationMinutes,
            customerType: record.customerType,
            start: record.startAt,
            end: record.endAt,
            feeCents: service == nil ? nil : record.discountedFeePerformanceCents,
            discountCents: record.discountTotalCents,
            status: status,
            collected: PaymentSplit(
                cash: record.cashServiceCents,
                card: record.cardServiceCents,
                giftCard: record.giftCardServiceCents,
            ),
            tip: PaymentSplit(cash: record.cashTipCents, card: record.cardTipCents, giftCard: record.giftCardTipCents),
            incomeCents: record.employeeTotalIncomeCents,
            isHighlighted: record.isHighlighted,
            hasPaymentMismatch: record.status == .confirmed && (record.paymentDifferenceCents ?? 0) != 0,
        )
    }

    /// `新客` / `老客`, or nil when the record has no mark.
    var customerTypeLabel: String? {
        switch customerType {
        case .new: tr("新客")
        case .returning: tr("老客")
        case .unknown, nil: nil
        }
    }

    /// `5:00–6:00 PM`, then `· 减 10` when the record has a discount (mockup `.rec-time`).
    func timeText(in timeZone: TimeZone) -> String {
        let range = StoreTime.displayRange(start: start, end: end, timeZone: timeZone)
        guard discountCents > 0 else { return range }
        return range + " · " + tr("减 %@", Money.wholeDollars(discountCents))
    }

    /// The fee as the chip writes it: whole dollars, or `未填写` without a service.
    var feeText: String {
        feeCents.map(Money.wholeDollars) ?? tr("未填写")
    }

    /// What VoiceOver reads for the record (tech spec 10.5): service, time, fee, payment method and amount,
    /// status. `extra` adds parts a view shows on its own, such as the duration or the income.
    func spokenText(in timeZone: TimeZone, extra: [String] = []) -> String {
        guard status != .placeholder else {
            return [tr("占位"), StoreTime.display(start, timeZone: timeZone)].joined(separator: ", ")
        }
        var parts = [serviceName] + extra + [timeText(in: timeZone)]
        parts.append(tr("大费") + " " + (feeCents.map(Money.usd) ?? tr("未填写")))
        if status == .pending {
            parts.append(tr("待结账"))
        } else {
            parts.append(tr("实收") + " " + PaymentBreakdown.spokenText(collected))
            parts.append(tr("小费") + " " + PaymentBreakdown.spokenText(tip))
        }
        if hasPaymentMismatch { parts.append(tr("实收服务费与应收金额不一致")) }
        if isHighlighted { parts.append(tr("高亮标记")) }
        if let customerTypeLabel { parts.append(customerTypeLabel) }
        return parts.joined(separator: ", ")
    }
}
