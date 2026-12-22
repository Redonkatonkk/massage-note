import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// `星期平均营业额` (design doc 5.6 item 4; mockup `.bars`): Monday to Sunday top to bottom, the highest day's bar in
/// the data color and the others gray, amounts right-aligned with cents. A weekday without closed days shows `—` and
/// no bar. Bar lengths are drawing ratios of the server's averages, not business numbers. At accessibility text sizes
/// the bar moves under the name and amount.
struct WeekdayRevenuePanel: View {
    let bars: [WeekdayBar]
    let closedDays: Int
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Panel(tr("星期平均营业额"), meta: tr("已日结 %d 天", closedDays)) {
            rows
                .padding(.top, MNSpace.tight)
                .padding([.horizontal, .bottom], MNSpace.panel)
                .accessibilityRepresentation {
                    VStack {
                        Text(WeekdayPresentation.summary(bars))
                        ForEach(bars) { bar in
                            Text(bar.isHighest ? "\(bar.name) \(bar.amount), \(tr("最高"))" : "\(bar.name) \(bar.amount)")
                        }
                    }
                }
        }
    }

    @ViewBuilder
    private var rows: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: MNSpace.item) {
                ForEach(bars) { bar in
                    VStack(alignment: .leading, spacing: MNSpace.tight) {
                        HStack(alignment: .firstTextBaseline) {
                            name(bar)
                            Spacer(minLength: MNSpace.item)
                            amount(bar)
                        }
                        BarTrack(ratio: ratio(bar), isHighest: bar.isHighest)
                    }
                }
            }
        } else {
            Grid(alignment: .leading, horizontalSpacing: MNSpace.item, verticalSpacing: MNSpace.item) {
                ForEach(bars) { bar in
                    GridRow {
                        name(bar)
                        BarTrack(ratio: ratio(bar), isHighest: bar.isHighest)
                        amount(bar).gridColumnAlignment(.trailing)
                    }
                }
            }
        }
    }

    private func name(_ bar: WeekdayBar) -> some View {
        Text(bar.name)
            .font(MNFont.body)
            .foregroundStyle(MNColor.text)
            .fixedSize()
    }

    private func amount(_ bar: WeekdayBar) -> some View {
        Text(bar.amount)
            .font(MNFont.body.weight(.medium))
            .foregroundStyle(bar.cents == nil ? MNColor.muted : MNColor.text)
            .money()
            .fixedSize()
    }

    /// The bar's share of the longest (the highest average); 0 for a missing or negative average.
    private func ratio(_ bar: WeekdayBar) -> CGFloat {
        let highest = bars.compactMap(\.cents).max() ?? 0
        guard let cents = bar.cents, cents > 0, highest > 0 else { return 0 }
        return CGFloat(cents) / CGFloat(highest)
    }
}

/// One bar on a full-width track.
private struct BarTrack: View {
    let ratio: CGFloat
    let isHighest: Bool
    @ScaledMetric(relativeTo: .subheadline) private var height: CGFloat = 8

    var body: some View {
        GeometryReader { proxy in
            RoundedRectangle(cornerRadius: height / 4)
                .fill(isHighest ? MNColor.accent : MNColor.chartMuted)
                .frame(width: proxy.size.width * min(max(ratio, 0), 1))
        }
        .frame(height: height)
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
    }
}
