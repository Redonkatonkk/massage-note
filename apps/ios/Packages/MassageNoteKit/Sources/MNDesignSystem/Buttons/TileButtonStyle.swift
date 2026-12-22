import SwiftUI

/// A large tile button with centered content.
///
/// - Solid (`.mnTile`, `.dur button`): white, control outline, radius 8, at least 68 pt tall, 16 semibold.
///   The quick-record durations: one tap saves.
/// - Dashed (`.mnTile(dashed: true)`, `.add`): no fill, dashed control outline, 13 semibold, at least
///   as tall as a record chip and stretching to the track's height. The `记一笔` tile at the end of a
///   record track; give it `.frame(width:)` from a `@ScaledMetric` of `MNSize.addTileWidth`.
///
/// The style sets the first line's font; give a second line `MNFont.body` and `MNColor.muted`.
/// Disabled: muted text, border outline, raised fill (solid only).
///
///     Button { save(option) } label: {
///         VStack(spacing: 0) {
///             Text(tr("%d 分钟", option.minutes)).money()
///             Text(Money.usd(option.price)).font(MNFont.body).foregroundStyle(MNColor.muted).money()
///         }
///     }
///     .buttonStyle(.mnTile)
public struct TileButtonStyle: ButtonStyle {
    private let dashed: Bool

    public init(dashed: Bool = false) {
        self.dashed = dashed
    }

    public func makeBody(configuration: Configuration) -> some View {
        TileButtonBody(configuration: configuration, dashed: dashed)
    }
}

public extension ButtonStyle where Self == TileButtonStyle {
    /// Solid choice tile (`.dur button`).
    static var mnTile: TileButtonStyle {
        TileButtonStyle()
    }

    /// Solid tile, or the dashed add tile of a record track (`.add`).
    static func mnTile(dashed: Bool) -> TileButtonStyle {
        TileButtonStyle(dashed: dashed)
    }
}

private struct TileButtonBody: View {
    let configuration: ButtonStyleConfiguration
    let dashed: Bool
    @Environment(\.isEnabled) private var isEnabled
    @ScaledMetric(relativeTo: .callout) private var tileHeight = MNSize.tile
    @ScaledMetric(relativeTo: .subheadline) private var chipHeight = MNSize.chipHeight

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: MNRadius.card)
        configuration.label
            .font(dashed ? MNFont.label.weight(.semibold) : MNFont.button)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? MNColor.text : MNColor.muted)
            .padding(MNSpace.item)
            .frame(
                maxWidth: .infinity,
                minHeight: dashed ? chipHeight : tileHeight,
                maxHeight: dashed ? .infinity : nil,
            )
            .background(fill, in: shape)
            .overlay { shape.strokeBorder(outline, style: StrokeStyle(lineWidth: 1, dash: dashed ? [4, 3] : [])) }
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.7 : 1)
    }

    private var fill: Color {
        if dashed { return .clear }
        return isEnabled ? MNColor.surface : MNColor.raised
    }

    private var outline: Color {
        isEnabled ? MNColor.control : MNColor.border
    }
}

#Preview("TileButtonStyle") {
    VStack(alignment: .leading, spacing: MNSpace.panel) {
        HStack(spacing: MNSpace.item) {
            ForEach([(60, "$80"), (90, "$120"), (120, "$150")], id: \.0) { minutes, price in
                Button(action: {}) {
                    VStack(spacing: 0) {
                        Text(verbatim: "\(minutes) 分钟").money()
                        Text(verbatim: price).font(MNFont.body).foregroundStyle(MNColor.muted).money()
                    }
                }
                .buttonStyle(.mnTile)
            }
        }
        HStack(spacing: MNSpace.item) {
            Button(action: {}) { Text(verbatim: "60 分钟") }.buttonStyle(.mnTile).disabled(true)
            Button(action: {}) {
                VStack(spacing: MNSpace.tight) {
                    Image(systemName: "plus").accessibilityHidden(true)
                    Text(verbatim: "记一笔")
                }
            }
            .buttonStyle(.mnTile(dashed: true))
            .frame(width: MNSize.addTileWidth)
            .accessibilityLabel(Text(verbatim: "给 Mei Lin 记一笔"))
        }
        .padding(MNSpace.item)
        .background(MNColor.raised)
    }
    .padding(MNSpace.page)
    .background(MNColor.surface)
}
