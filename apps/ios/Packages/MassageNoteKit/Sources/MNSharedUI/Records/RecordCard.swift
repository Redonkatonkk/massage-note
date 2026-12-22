import MNCore
import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// The employee's full-width record card (`.myrec`, design doc 5.1): line one is the service, its minutes and
/// new or returning; line two the time; line three the fee, what was collected and the tip by payment method.
/// On the right is this record's income, or a `结账` button while payment is pending. A placeholder is a
/// single gray line with its time.
///
/// Tapping the card calls `onOpen`; `结账` calls `onCheckout` (open the record focused on payment). VoiceOver
/// reads the card as one button with `结账` as a named action. `.disabled(true)` makes it read-only (history).
/// Pair it with `.recordZoomSource(id:in:)` for the zoom into the record.
public struct RecordCard: View {
    @Environment(\.isEnabled) private var isEnabled
    private let summary: RecordSummary
    private let timeZone: TimeZone
    private let onOpen: () -> Void
    private let onCheckout: () -> Void

    /// `timeZone` is the store's time zone (`StoreContext.timeZone`).
    public init(
        _ summary: RecordSummary,
        timeZone: TimeZone,
        onOpen: @escaping () -> Void,
        onCheckout: @escaping () -> Void,
    ) {
        self.summary = summary
        self.timeZone = timeZone
        self.onOpen = onOpen
        self.onCheckout = onCheckout
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: MNRadius.card)
        Group {
            if summary.status == .placeholder {
                placeholder
            } else {
                record
            }
        }
        .padding(.vertical, MNSpace.inset)
        .padding(.horizontal, MNSpace.panel)
        .frame(maxWidth: .infinity, minHeight: MNSize.touch, alignment: .leading)
        .background {
            shape.fill(background)
                .overlay { shape.strokeBorder(summary.isHighlighted ? MNColor.accentLine : MNColor.border) }
                .overlay {
                    if summary.status == .pending {
                        PendingRecordShimmer()
                    }
                }
        }
        .contentShape(shape)
        .onTapGesture {
            if isEnabled { onOpen() }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(spokenText))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction {
            if isEnabled { onOpen() }
        }
        .accessibilityActions {
            if isEnabled, summary.status == .pending {
                Button(tr("结账"), action: onCheckout)
            }
        }
    }

    private var background: Color {
        if summary.status == .placeholder { return MNColor.raised }
        return summary.isHighlighted ? MNColor.accentSoft : MNColor.surface
    }

    private var record: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight / 2) {
            HStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
                FlowLayout(spacing: MNSpace.panel) {
                    Text(summary.serviceName)
                        .font(MNFont.body.weight(.semibold))
                        .foregroundStyle(MNColor.text)
                    if let minutes = summary.durationMinutes {
                        Text(tr("%d 分钟", minutes))
                            .font(MNFont.chip)
                            .foregroundStyle(MNColor.muted)
                            .money()
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let customerType = summary.customerTypeLabel {
                    Text(customerType)
                        .font(MNFont.tick)
                        .foregroundStyle(MNColor.muted)
                        .fixedSize()
                }
            }
            Text(summary.timeText(in: timeZone))
                .font(MNFont.chip)
                .foregroundStyle(MNColor.muted)
                .money()
            AdaptiveStack(spacing: MNSpace.panel) {
                FlowLayout(spacing: MNSpace.tight) {
                    Text(summary.feeText)
                        .font(summary.feeCents == nil ? MNFont.label : MNFont.summary.weight(.bold))
                        .foregroundStyle(summary.feeCents == nil ? MNColor.muted : MNColor.text)
                        .money()
                        .fixedSize()
                    payment
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                trailing
            }
            .frame(minHeight: MNSize.control)
        }
    }

    @ViewBuilder private var payment: some View {
        if summary.status == .pending {
            StatusPill(tr("待结账"), tone: .pending)
        } else {
            PaymentMarks(split: summary.collected, precision: .wholeDollars, label: tr("实收"))
            if summary.hasPaymentMismatch { PaymentMismatchMark() }
            PaymentMarks(split: summary.tip, precision: .wholeDollars, label: tr("小费"), gap: MNSpace.item)
        }
    }

    @ViewBuilder private var trailing: some View {
        if summary.status == .pending {
            Button(tr("结账"), action: onCheckout)
                .buttonStyle(.mnSecondary)
        } else if let income = summary.incomeCents {
            HStack(alignment: .firstTextBaseline, spacing: MNSpace.label) {
                RecordLabel(tr("收入"))
                Text(Money.usd(income))
                    .font(MNFont.bodyStrong)
                    .foregroundStyle(MNColor.text)
                    .money()
                    .fixedSize()
            }
        }
    }

    private var placeholder: some View {
        HStack(spacing: MNSpace.item) {
            Text(tr("占位"))
                .font(MNFont.body.weight(.semibold))
            Text(StoreTime.display(summary.start, timeZone: timeZone))
                .font(MNFont.label)
                .money()
        }
        .foregroundStyle(MNColor.muted)
    }

    private var spokenText: String {
        var extra: [String] = []
        if let minutes = summary.durationMinutes { extra.append(tr("%d 分钟", minutes)) }
        var text = summary.spokenText(in: timeZone, extra: extra)
        if summary.status == .confirmed, let income = summary.incomeCents {
            text += ", " + tr("收入") + " " + Money.usd(income)
        }
        return text
    }
}

#Preview("RecordCard") {
    let start = Date(timeIntervalSince1970: 1_797_631_200) // 2026-12-18 5:00 PM in New York
    let zone = TimeZone(identifier: "America/New_York") ?? .current
    ScrollView {
        VStack(spacing: MNSpace.item) {
            RecordCard(
                RecordSummary(
                    serviceName: "大身体",
                    durationMinutes: 60,
                    customerType: .returning,
                    start: start,
                    end: start.addingTimeInterval(3600),
                    feeCents: 8000,
                    status: .pending,
                ),
                timeZone: zone,
                onOpen: {},
                onCheckout: {},
            )
            RecordCard(
                RecordSummary(
                    serviceName: "足疗",
                    durationMinutes: 60,
                    start: start.addingTimeInterval(-4800),
                    end: start.addingTimeInterval(-1200),
                    feeCents: 5000,
                    status: .confirmed,
                    collected: PaymentSplit(cash: 5000),
                    tip: PaymentSplit(cash: 1000),
                    incomeCents: 4000,
                ),
                timeZone: zone,
                onOpen: {},
                onCheckout: {},
            )
            RecordCard(
                RecordSummary(
                    serviceName: "大身体",
                    durationMinutes: 90,
                    customerType: .new,
                    start: start.addingTimeInterval(-11400),
                    end: start.addingTimeInterval(-6000),
                    feeCents: 12000,
                    status: .confirmed,
                    collected: PaymentSplit(card: 12000),
                    tip: PaymentSplit(cash: 2000),
                    incomeCents: 9200,
                    isHighlighted: true,
                ),
                timeZone: zone,
                onOpen: {},
                onCheckout: {},
            )
            RecordCard(
                RecordSummary(
                    serviceName: "Combo",
                    durationMinutes: 90,
                    customerType: .returning,
                    start: start.addingTimeInterval(-17700),
                    end: start.addingTimeInterval(-12300),
                    feeCents: 11000,
                    status: .confirmed,
                    collected: PaymentSplit(giftCard: 11000),
                    tip: PaymentSplit(card: 2500),
                    incomeCents: 9100,
                ),
                timeZone: zone,
                onOpen: {},
                onCheckout: {},
            )
            RecordCard(
                RecordSummary(serviceName: "", start: start.addingTimeInterval(-10800), feeCents: nil, status: .placeholder),
                timeZone: zone,
                onOpen: {},
                onCheckout: {},
            )
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.ground)
}

#Preview("RecordCard, accessibility size") {
    let start = Date(timeIntervalSince1970: 1_797_631_200)
    VStack(spacing: MNSpace.item) {
        RecordCard(
            RecordSummary(
                serviceName: "大身体",
                durationMinutes: 60,
                customerType: .returning,
                start: start,
                end: start.addingTimeInterval(3600),
                feeCents: 8000,
                status: .pending,
            ),
            timeZone: TimeZone(identifier: "America/New_York") ?? .current,
            onOpen: {},
            onCheckout: {},
        )
        RecordCard(
            RecordSummary(
                serviceName: "Combo",
                durationMinutes: 90,
                start: start.addingTimeInterval(-17700),
                end: start.addingTimeInterval(-12300),
                feeCents: 11000,
                status: .confirmed,
                collected: PaymentSplit(card: 11000),
                tip: PaymentSplit(card: 2500),
                incomeCents: 9100,
            ),
            timeZone: TimeZone(identifier: "America/New_York") ?? .current,
            onOpen: {},
            onCheckout: {},
        )
    }
    .padding(MNSpace.page)
    .background(MNColor.ground)
    .dynamicTypeSize(.accessibility3)
}
