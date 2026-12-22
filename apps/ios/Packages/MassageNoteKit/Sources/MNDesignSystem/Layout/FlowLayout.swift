import SwiftUI

/// Places children left to right and wraps to a new line when the next one does not fit
/// (CSS `flex-wrap: wrap`, e.g. a row subtitle `12:05–1:35 PM · 大费 [110] · 小费 [25]`).
/// Children are centered vertically within their line.
public struct FlowLayout: Layout {
    private let spacing: CGFloat
    private let lineSpacing: CGFloat

    /// Defaults follow `.row-s { gap: 2px 6px }`.
    public init(spacing: CGFloat = MNSpace.label, lineSpacing: CGFloat = 2) {
        self.spacing = spacing
        self.lineSpacing = lineSpacing
    }

    public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let lines = lines(of: subviews, maxWidth: proposal.width ?? .infinity)
        guard !lines.isEmpty else { return .zero }
        let width = lines.map(\.width).max() ?? 0
        let height = lines.map(\.height).reduce(0, +) + lineSpacing * CGFloat(lines.count - 1)
        return CGSize(width: width, height: height)
    }

    /// Breaks lines at the proposed width, as `sizeThatFits` measured, not at `bounds.width`: the parent rounds the
    /// bounds to whole pixels, so a line that fits exactly could otherwise lose a fraction of a point and push its
    /// last child onto a line nobody reserved, over the next row.
    public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var y = bounds.minY
        for line in lines(of: subviews, maxWidth: max(bounds.width, proposal.width ?? .infinity)) {
            var x = bounds.minX
            for item in line.items {
                let origin = CGPoint(x: x, y: y + (line.height - item.size.height) / 2)
                subviews[item.index].place(at: origin, anchor: .topLeading, proposal: ProposedViewSize(item.size))
                x += item.size.width + spacing
            }
            y += line.height + lineSpacing
        }
    }

    private struct Item {
        let index: Int
        let size: CGSize
    }

    private struct Line {
        var items: [Item] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func lines(of subviews: Subviews, maxWidth: CGFloat) -> [Line] {
        var lines: [Line] = []
        var current = Line()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(ProposedViewSize(width: maxWidth, height: nil))
            if !current.items.isEmpty, current.width + spacing + size.width > maxWidth {
                lines.append(current)
                current = Line()
            }
            current.width += (current.items.isEmpty ? 0 : spacing) + size.width
            current.height = max(current.height, size.height)
            current.items.append(Item(index: index, size: size))
        }
        if !current.items.isEmpty { lines.append(current) }
        return lines
    }
}

#Preview("FlowLayout") {
    VStack(alignment: .leading, spacing: MNSpace.panel) {
        FlowLayout {
            Text(verbatim: "12:05–1:35 PM").money()
            Text(verbatim: "大费 110")
            Text(verbatim: "小费 25")
        }
        .frame(width: 140, alignment: .leading)
        .border(MNColor.rule)
        FlowLayout {
            Text(verbatim: "12:05–1:35 PM").money()
            Text(verbatim: "大费 110")
            Text(verbatim: "小费 25")
        }
    }
    .font(MNFont.label)
    .foregroundStyle(MNColor.muted)
    .padding()
}
