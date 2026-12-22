import MNCore
import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// The owner board's record chip (`.rec`, tech spec 9.4 "小卡上的内容"): service short name and customer
/// type, time, the fee in whole dollars, then what was collected and the tip, each marked by payment method.
/// A pending record shows `待结账` instead of the payment; a placeholder is a white chip crossed out in gray
/// with its time only. Highlighted records sit on `MNColor.accentSoft`.
///
/// The chip has two tap areas: the money rows call `onOpenPayment` (open the record focused on 刷卡大费),
/// the rest calls `onOpen` (design doc 5.1). VoiceOver reads the chip as one button whose default action is
/// `onOpen`; `客人付款` is a named action. `.disabled(true)` makes it read-only. The width is
/// `MNSize.chipWidth`; larger text makes it taller and never truncates an amount, and a label that is still too wide
/// shrinks (`RecordLabel`). Pair it with
/// `.recordZoomSource(id:in:)` for the zoom into the record.
public struct RecordChip: View {
    @Environment(\.isEnabled) private var isEnabled
    private let summary: RecordSummary
    private let timeZone: TimeZone
    private let isSaving: Bool
    private let onOpen: () -> Void
    private let onOpenPayment: () -> Void

    /// - Parameters:
    ///   - timeZone: the store's time zone (`StoreContext.timeZone`); times are never shown in the phone's zone.
    ///   - isSaving: a record still being written (quick record, tech spec 9.5): shows `正在保存…` and takes no taps.
    public init(
        _ summary: RecordSummary,
        timeZone: TimeZone,
        isSaving: Bool = false,
        onOpen: @escaping () -> Void,
        onOpenPayment: @escaping () -> Void,
    ) {
        self.summary = summary
        self.timeZone = timeZone
        self.isSaving = isSaving
        self.onOpen = onOpen
        self.onOpenPayment = onOpenPayment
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
        .frame(width: MNSize.chipWidth)
        .frame(minHeight: MNSize.chipHeight)
        .background {
            ZStack {
                if summary.isHighlighted {
                    shape.fill(MNColor.accentSoft).overlay { shape.strokeBorder(MNColor.accentLine) }
                } else {
                    shape.fill(MNColor.surface).shadow(.chip)
                }
                if summary.status == .pending, !isSaving {
                    PendingRecordShimmer()
                }
            }
        }
        .contentShape(shape)
        .disabled(isSaving)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(summary.spokenText(in: timeZone) + (isSaving ? ", " + tr("正在保存…") : "")))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction {
            if canTap { onOpen() }
        }
        .accessibilityActions {
            if canTap, summary.status != .placeholder {
                Button(tr("客人付款"), action: onOpenPayment)
            }
        }
    }

    private var canTap: Bool { isEnabled && !isSaving }

    private var record: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: 0) {
                    heading
                    Text(summary.timeText(in: timeZone))
                        .font(MNFont.chip)
                        .foregroundStyle(MNColor.muted)
                        .money()
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.top, MNSpace.item)
                .padding(.bottom, MNSpace.tight / 2)
                .padding(.horizontal, MNSpace.inset)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            Button(action: onOpenPayment) {
                VStack(alignment: .leading, spacing: 0) {
                    FlowLayout(spacing: MNSpace.tight) {
                        Text(summary.feeText)
                            .font(summary.feeCents == nil ? MNFont.label : MNFont.summary.weight(.bold))
                            .foregroundStyle(summary.feeCents == nil ? MNColor.muted : MNColor.text)
                            .money()
                            .fixedSize()
                        collectedMarks
                    }
                    FlowLayout(spacing: MNSpace.tight) {
                        if summary.status == .pending || isSaving {
                            RecordLabel(tr("小费"))
                            Text(verbatim: "—").font(MNFont.label).foregroundStyle(MNColor.muted)
                        } else {
                            PaymentMarks(split: summary.tip, precision: .wholeDollars, label: tr("小费"))
                        }
                    }
                }
                .padding(.top, MNSpace.tight / 2)
                .padding(.bottom, MNSpace.item)
                .padding(.horizontal, MNSpace.inset)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(ChipAreaButtonStyle())
    }

    /// The service name with 新客 / 老客 beside it, or below it when the two do not fit on one line: an English name cut
    /// to `Large B…` does not tell the services apart.
    private var heading: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: MNSpace.tight) {
                serviceName(lines: 1)
                customerType
            }
            VStack(alignment: .leading, spacing: 0) {
                serviceName(lines: 2)
                customerType
            }
        }
    }

    private func serviceName(lines: Int) -> some View {
        Text(summary.serviceName)
            .font(MNFont.body.weight(.semibold))
            .foregroundStyle(MNColor.text)
            .lineLimit(lines)
            // The row's height is not known here yet; without this the second line is given up for it.
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var customerType: some View {
        if let label = summary.customerTypeLabel {
            RecordLabel(label)
        }
    }

    @ViewBuilder private var collectedMarks: some View {
        if isSaving {
            savingMark
        } else if summary.status == .pending {
            StatusPill(tr("待结账"), tone: .pending)
        } else {
            PaymentMarks(split: summary.collected, precision: .wholeDollars, label: tr("实收"))
            if summary.hasPaymentMismatch { PaymentMismatchMark() }
        }
    }

    private var savingMark: some View {
        HStack(spacing: MNSpace.tight) {
            ProgressView().controlSize(.mini)
            Text(tr("正在保存…")).font(MNFont.chip).foregroundStyle(MNColor.muted)
        }
    }

    private var placeholder: some View {
        Button(action: onOpen) {
            VStack(spacing: MNSpace.item) {
                Text(StoreTime.display(summary.start, timeZone: timeZone))
                    .font(MNFont.chip)
                    .foregroundStyle(MNColor.muted)
                    .money()
                    .padding(.horizontal, MNSpace.label)
                    .background(MNColor.surface)
                if isSaving {
                    // On its own ground, so the cross does not run through it.
                    savingMark
                        .padding(.horizontal, MNSpace.label)
                        .background(MNColor.surface)
                }
            }
            .padding(.top, MNSpace.item)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background { PlaceholderCross() }
            .clipShape(.rect(cornerRadius: MNRadius.card))
            .contentShape(Rectangle())
        }
        .buttonStyle(ChipAreaButtonStyle())
    }
}

/// Two gray diagonals across a placeholder chip (`.rec.ph svg`).
private struct PlaceholderCross: View {
    var body: some View {
        Canvas { context, size in
            var path = Path()
            path.move(to: .zero)
            path.addLine(to: CGPoint(x: size.width, y: size.height))
            path.move(to: CGPoint(x: size.width, y: 0))
            path.addLine(to: CGPoint(x: 0, y: size.height))
            context.stroke(path, with: .color(MNColor.chartMuted), lineWidth: 2)
        }
        .accessibilityHidden(true)
    }
}

#Preview("RecordChip") {
    let start = Date(timeIntervalSince1970: 1_797_631_200) // 2026-12-18 5:00 PM in New York
    let zone = TimeZone(identifier: "America/New_York") ?? .current
    ScrollView(.horizontal) {
        HStack(spacing: MNSpace.item) {
            RecordChip(
                RecordSummary(
                    serviceName: "Combo",
                    customerType: .returning,
                    start: start.addingTimeInterval(-17700),
                    end: start.addingTimeInterval(-12300),
                    feeCents: 11000,
                    status: .confirmed,
                    collected: PaymentSplit(card: 11000),
                    tip: PaymentSplit(card: 2500),
                ),
                timeZone: zone,
                onOpen: {},
                onOpenPayment: {},
            )
            RecordChip(
                RecordSummary(
                    serviceName: "Combo",
                    customerType: .new,
                    start: start.addingTimeInterval(-14400),
                    end: start.addingTimeInterval(-9000),
                    feeCents: 11000,
                    status: .confirmed,
                    collected: PaymentSplit(giftCard: 11000),
                    tip: PaymentSplit(cash: 2000),
                ),
                timeZone: zone,
                onOpen: {},
                onOpenPayment: {},
            )
            RecordChip(
                RecordSummary(
                    serviceName: "大身体",
                    customerType: .returning,
                    start: start.addingTimeInterval(-7200),
                    end: start.addingTimeInterval(-1800),
                    feeCents: 11000,
                    discountCents: 1000,
                    status: .confirmed,
                    collected: PaymentSplit(card: 11000),
                    tip: PaymentSplit(card: 2200),
                    isHighlighted: true,
                ),
                timeZone: zone,
                onOpen: {},
                onOpenPayment: {},
            )
            RecordChip(
                RecordSummary(
                    serviceName: "大身体",
                    customerType: .returning,
                    start: start,
                    end: start.addingTimeInterval(3600),
                    feeCents: 8000,
                    status: .pending,
                ),
                timeZone: zone,
                onOpen: {},
                onOpenPayment: {},
            )
            RecordChip(
                RecordSummary(serviceName: "", start: start.addingTimeInterval(-10800), feeCents: nil, status: .placeholder),
                timeZone: zone,
                onOpen: {},
                onOpenPayment: {},
            )
            RecordChip(
                RecordSummary(serviceName: "", start: start, feeCents: nil, status: .placeholder),
                timeZone: zone,
                isSaving: true,
                onOpen: {},
                onOpenPayment: {},
            )
            RecordChip(
                RecordSummary(serviceName: "足疗", start: start, end: start.addingTimeInterval(3600), feeCents: 5000, status: .pending),
                timeZone: zone,
                isSaving: true,
                onOpen: {},
                onOpenPayment: {},
            )
            RecordChip(
                RecordSummary(
                    serviceName: "足疗",
                    start: start.addingTimeInterval(-4800),
                    end: start.addingTimeInterval(-1200),
                    feeCents: 5000,
                    status: .confirmed,
                    collected: PaymentSplit(cash: 4000),
                    tip: PaymentSplit(),
                    hasPaymentMismatch: true,
                ),
                timeZone: zone,
                onOpen: {},
                onOpenPayment: {},
            )
        }
        .padding(MNSpace.panel)
    }
    .background(MNColor.raised)
}

#Preview("RecordChip, accessibility size") {
    let start = Date(timeIntervalSince1970: 1_797_631_200)
    HStack(alignment: .top, spacing: MNSpace.item) {
        RecordChip(
            RecordSummary(
                serviceName: "大身体",
                customerType: .returning,
                start: start.addingTimeInterval(-7200),
                end: start.addingTimeInterval(-1800),
                feeCents: 12000,
                discountCents: 1000,
                status: .confirmed,
                collected: PaymentSplit(cash: 2000, card: 9000),
                tip: PaymentSplit(card: 2200),
            ),
            timeZone: TimeZone(identifier: "America/New_York") ?? .current,
            onOpen: {},
            onOpenPayment: {},
        )
        RecordChip(
            RecordSummary(serviceName: "大身体", start: start, end: start.addingTimeInterval(3600), feeCents: 8000, status: .pending),
            timeZone: TimeZone(identifier: "America/New_York") ?? .current,
            onOpen: {},
            onOpenPayment: {},
        )
    }
    .padding(MNSpace.panel)
    .background(MNColor.raised)
    .dynamicTypeSize(.accessibility5)
}
