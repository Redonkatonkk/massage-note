import MNStrings
import SwiftUI

/// A period-over-period change (`.delta`): `▲ 3.4% 较前 7 天`.
///
/// Color shows good or bad, not direction (design doc 4.2): with `higherIsBetter` an increase is
/// `MNColor.positive` and a decrease `MNColor.negative`; set it to `false` for costs. No change and
/// no comparable data are muted gray. The arrow and the text always state the change, so color is
/// never the only signal. The caller formats `change` (the server's numbers; no math here).
public struct Delta: View {
    /// Which way the value moved, or that there is nothing to compare with.
    public enum Trend: Sendable {
        case up, down, unchanged, unavailable
    }

    private let change: String
    private let trend: Trend
    private let comparison: String?
    private let higherIsBetter: Bool

    /// - Parameters:
    ///   - change: the formatted change, e.g. `3.4%`; for `.unavailable` the reason, e.g. `暂无可比数据`.
    ///   - comparison: what it is compared with, e.g. `较前 7 天`.
    public init(_ change: String, trend: Trend, comparison: String? = nil, higherIsBetter: Bool = true) {
        self.change = change
        self.trend = trend
        self.comparison = comparison
        self.higherIsBetter = higherIsBetter
    }

    public var body: some View {
        Group {
            if let comparison {
                Text("\(changeText) \(comparison)")
            } else {
                changeText
            }
        }
        .font(MNFont.label)
        .foregroundStyle(MNColor.muted)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(spokenText))
    }

    private var changeText: Text {
        let value = Text(change).money().fontWeight(trend == .unavailable ? .regular : .semibold)
        let text = symbolName.map { Text("\(Image(systemName: $0)) \(value)") } ?? value
        return text.foregroundStyle(tone)
    }

    private var symbolName: String? {
        switch trend {
        case .up: "arrowtriangle.up.fill"
        case .down: "arrowtriangle.down.fill"
        case .unchanged, .unavailable: nil
        }
    }

    private var tone: Color {
        switch trend {
        case .up: higherIsBetter ? MNColor.positive : MNColor.negative
        case .down: higherIsBetter ? MNColor.negative : MNColor.positive
        case .unchanged, .unavailable: MNColor.muted
        }
    }

    private var spokenText: String {
        let spokenChange = switch trend {
        case .up: "\(tr("上升")) \(change)"
        case .down: "\(tr("下降")) \(change)"
        case .unchanged: "\(tr("持平")) \(change)"
        case .unavailable: change
        }
        return [spokenChange, comparison].compactMap(\.self).joined(separator: ", ")
    }
}

#Preview("Delta") {
    VStack(alignment: .leading, spacing: MNSpace.item) {
        Delta("3.4%", trend: .up, comparison: "较前 7 天")
        Delta("1.8%", trend: .down, comparison: "较前 30 天")
        Delta("12.0%", trend: .up, comparison: "较上月", higherIsBetter: false)
        Delta("0.0%", trend: .unchanged, comparison: "较前 30 天")
        Delta("暂无可比数据", trend: .unavailable)
    }
    .padding()
    .background(MNColor.surface)
}
