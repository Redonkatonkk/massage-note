import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// 今日记工 (design doc 5.4): one row per record by start time; service and time, how the fee and the tip were paid,
/// and the record's earnings on the right. A record waiting for payment shows 待结账 and 未计入 instead.
struct StatementRecordsPanel: View {
    let statement: DayStatement

    var body: some View {
        let records = statement.records
        Panel(tr("今日记工"), meta: tr("%d 笔", records.count), separated: true) {
            if records.isEmpty {
                EmptyStateView(tr("这个营业日还没有记工。"))
                    .padding(MNSpace.panel)
            } else {
                let timeZone = TimeZone(identifier: statement.preview.storeTimezone) ?? .current
                ForEach(records) { record in
                    StatementRecordRow(record: record, timeZone: timeZone)
                }
            }
        }
    }
}

/// One record (`.row` in the earnings mockup; content as `employee-closing-template.ts:73-89`).
struct StatementRecordRow: View {
    let record: EmployeeClosingRecord
    /// The store's time zone: record times are store times (tech spec 4.2).
    let timeZone: TimeZone

    var body: some View {
        ListRow {
            Text(title)
        } subtitle: {
            Text(StoreTime.displayRange(start: record.startAt, end: record.endAt, timeZone: timeZone))
                .money()
            if isConfirmed {
                labeled(tr("大费"), PaymentSplit(
                    cash: record.cashServiceCents,
                    card: record.cardServiceCents,
                    giftCard: record.giftCardServiceCents,
                ))
                labeled(tr("小费"), PaymentSplit(
                    cash: record.cashTipCents,
                    card: record.cardTipCents,
                    giftCard: record.giftCardTipCents,
                ))
            }
            if let discount = record.discountTotalCents, discount > 0 {
                Text(tr("减 %@", Money.usdPrecise(discount)))
                    .money()
            }
            if !record.addons.isEmpty {
                Text(tr("加项：%@", addonNames))
            }
        } trailing: {
            trailing
        }
        .background(record.isHighlighted == true && isConfirmed ? MNColor.accentSoft : .clear)
    }

    private var isConfirmed: Bool { record.status == .confirmed }

    private var title: String {
        if record.serviceSelected == false { return tr("待选项目") }
        return MNStrings.catalogName(record.serviceShortName.isEmpty ? record.serviceName : record.serviceShortName)
    }

    private var addonNames: String {
        record.addons
            .map { MNStrings.catalogName($0.shortName.isEmpty ? $0.name : $0.shortName) }
            .joined(separator: " ＋ ") // the web's full-width plus between add-ons
    }

    @ViewBuilder private var trailing: some View {
        if isConfirmed {
            if let income = record.employeeIncomeCents {
                RowValue(Money.usdPrecise(income))
            } else {
                RowValue(tr("未确认"), isMuted: true)
            }
        } else {
            VStack(alignment: .trailing, spacing: MNSpace.tight) {
                StatusPill(tr("待结账"), tone: .pending)
                Text(tr("未计入"))
                    .font(MNFont.chip)
                    .foregroundStyle(MNColor.muted)
            }
        }
    }

    /// `大费 [110.00]`: the payment marks with cents; a confirmed record without any payment field (the server sent
    /// none) shows 未确认, as the web's statement does (`paymentParts` in `employee-closing-template.ts:62-68`).
    private func labeled(_ label: String, _ split: PaymentSplit) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: MNSpace.tight) {
            Text(label)
            if split.cash == nil, split.card == nil, split.giftCard == nil {
                Text(tr("未确认"))
            } else {
                PaymentBreakdown(split, precision: .cents)
            }
        }
    }
}
