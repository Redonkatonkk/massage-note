import SwiftUI

/// A muted label above a number (`.kl` + `.kv`): a metric strip cell, the employee row footer
/// (`.emp-f`), the record editor's 折后应收 / 实收大费 and a page's answer number (`.answer .big`).
/// The number uses monospaced digits and may carry a small unit (`笔`). It never breaks across lines;
/// in a narrow column it shrinks (down to half) instead. The label wraps. The label stays visible
/// while the number is redacted for loading. VoiceOver reads label, number and unit as one element.
public struct LabeledValue: View {
    /// How prominent the number is.
    public enum Size: Sendable {
        /// 12 label, 15 semibold number (`.emp-f`).
        case compact
        /// 13 label, 20 semibold number (`.kl` + `.kv`).
        case summary
        /// 13 label, 32 bold number: the one answer of a screen (`.answer .big`).
        case answer
    }

    private let label: String
    private let value: String
    private let unit: String?
    private let size: Size
    private let requestedAlignment: HorizontalAlignment
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// - Parameters:
    ///   - value: the formatted number, e.g. `$780` or `9`.
    ///   - unit: small muted text after the number, e.g. `笔`.
    ///   - alignment: `.trailing` for a right-hand column (`实收大费`, `总收入` in `.emp-f`); leading at accessibility
    ///     text sizes, where `AdaptiveStack` puts the columns below each other.
    public init(
        _ label: String,
        value: String,
        unit: String? = nil,
        size: Size = .summary,
        alignment: HorizontalAlignment = .leading,
    ) {
        self.label = label
        self.value = value
        self.unit = unit
        self.size = size
        requestedAlignment = alignment
    }

    public var body: some View {
        VStack(alignment: alignment, spacing: 0) {
            Text(label)
                .font(size == .compact ? MNFont.chip : MNFont.label)
                .foregroundStyle(MNColor.muted)
                .unredacted()
            HStack(alignment: .firstTextBaseline, spacing: MNSpace.tight) {
                Text(value)
                    .font(valueFont)
                    .foregroundStyle(MNColor.text)
                    .money()
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                if let unit {
                    Text(unit).font(MNFont.chip).foregroundStyle(MNColor.muted)
                }
            }
        }
        .multilineTextAlignment(textAlignment)
        .accessibilityElement(children: .combine)
    }

    private var alignment: HorizontalAlignment {
        dynamicTypeSize.isAccessibilitySize ? .leading : requestedAlignment
    }

    private var valueFont: Font {
        switch size {
        case .compact: MNFont.bodyStrong
        case .summary: MNFont.summary
        case .answer: MNFont.answer
        }
    }

    private var textAlignment: TextAlignment {
        switch alignment {
        case .center: .center
        case .trailing: .trailing
        default: .leading
        }
    }
}

#Preview("LabeledValue") {
    VStack(spacing: MNSpace.panel) {
        Panel {
            HStack(alignment: .lastTextBaseline) {
                LabeledValue("今日已确认收入", value: "$223.00", size: .answer)
                    .frame(maxWidth: .infinity, alignment: .leading)
                StatusPill("另有 1 笔待结账", tone: .pending)
            }
            .padding(MNSpace.panel)
        }
        Panel {
            HStack(alignment: .bottom) {
                LabeledValue("折后应收", value: "$110.00")
                    .frame(maxWidth: .infinity, alignment: .leading)
                LabeledValue("实收大费", value: "$110.00", size: .answer, alignment: .trailing)
            }
            .padding(MNSpace.panel)
        }
        Panel {
            HStack {
                LabeledValue("大费", value: "$360", size: .compact)
                    .frame(maxWidth: .infinity, alignment: .leading)
                LabeledValue("小费", value: "$55", size: .compact, alignment: .center)
                    .frame(maxWidth: .infinity)
                LabeledValue("总收入", value: "$271", size: .compact, alignment: .trailing)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .padding(.horizontal, MNSpace.panel)
            .padding(.vertical, MNSpace.item)
        }
        Panel {
            LabeledValue("记工", value: "9", unit: "笔")
                .padding(MNSpace.panel)
        }
        .redacted(reason: .placeholder)
    }
    .padding(MNSpace.page)
    .background(MNColor.ground)
}
