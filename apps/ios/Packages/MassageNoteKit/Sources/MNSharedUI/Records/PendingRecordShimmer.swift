import MNDesignSystem
import SwiftUI

/// The web's pending-payment sweep: three bands around the rim with soft light just inside the edge.
struct PendingRecordShimmer: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var visible = true
    @State private var startedAt = Date.now

    private static let cycleDuration = 5.8

    var body: some View {
        let animates = visible && !reduceMotion && scenePhase == .active
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !animates)) { frame in
            let elapsed = animates ? max(0, frame.date.timeIntervalSince(startedAt)) : 0
            let progress = elapsed.truncatingRemainder(dividingBy: Self.cycleDuration) / Self.cycleDuration
            let sweep = Self.sweep(at: progress)
            Canvas { context, size in
                Self.draw(in: context, size: size, turns: sweep.turns, depth: sweep.depth)
            }
        }
        .onGeometryChange(for: Bool.self) { geometry in
            let card = CGRect(origin: .zero, size: geometry.size)
            let inTrack = geometry.bounds(of: .scrollView(axis: .horizontal))?.intersects(card) ?? true
            let onBoard = geometry.bounds(of: .scrollView(axis: .vertical))?.intersects(card) ?? true
            return inTrack && onBoard
        } action: { visible in
            self.visible = visible
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// The same angle and depth keyframes as web workspace.css.
    private static let keyframes: [(time: Double, turns: Double, depth: CGFloat)] = [
        (0, 0, 24), (0.22, 0.22, 31), (0.48, 0.42, 19), (0.72, 0.72, 28), (1, 1, 24),
    ]

    private static func sweep(at progress: Double) -> (turns: Double, depth: CGFloat) {
        let endIndex = keyframes.dropFirst().firstIndex { progress <= $0.time } ?? keyframes.index(before: keyframes.endIndex)
        let start = keyframes[endIndex - 1]
        let end = keyframes[endIndex]
        let fraction = (progress - start.time) / (end.time - start.time)
        return (start.turns + fraction * (end.turns - start.turns), start.depth + fraction * (end.depth - start.depth))
    }

    private static let bands: Gradient = {
        let teal = Color(.sRGB, red: 77 / 255, green: 124 / 255, blue: 121 / 255)
        let gray = Color(.sRGB, red: 94 / 255, green: 116 / 255, blue: 131 / 255)
        let blue = Color(.sRGB, red: 100 / 255, green: 114 / 255, blue: 140 / 255)
        return Gradient(stops: [
            .init(color: .clear, location: 0.03),
            .init(color: teal.opacity(0.32), location: 0.14),
            .init(color: teal, location: 0.26),
            .init(color: .clear, location: 0.34),
            .init(color: .clear, location: 0.38),
            .init(color: MNColor.chartMuted, location: 0.45),
            .init(color: gray, location: 0.54),
            .init(color: gray.opacity(0.48), location: 0.59),
            .init(color: .clear, location: 0.65),
            .init(color: .clear, location: 0.71),
            .init(color: blue.opacity(0.4), location: 0.81),
            .init(color: blue, location: 0.90),
            .init(color: .clear, location: 0.98),
        ])
    }()

    private static func draw(in context: GraphicsContext, size: CGSize, turns: Double, depth: CGFloat) {
        guard size.width > 0, size.height > 0 else { return }
        let shape = RoundedRectangle(cornerRadius: MNRadius.card)
        let rect = CGRect(origin: .zero, size: size)
        let boundary = shape.path(in: rect)
        var light = context
        light.clip(to: boundary)
        light.clipToLayer { mask in
            // Elliptical masks offset along each edge give the bands uneven tails inside the card.
            lobe(in: mask, x: size.width * 0.26, y: 0, width: size.width * 0.84, height: depth)
            lobe(in: mask, x: size.width, y: size.height * 0.36, width: 47 - depth, height: size.height * 0.74)
            lobe(in: mask, x: size.width * 0.68, y: size.height, width: size.width * 0.73, height: 56 - depth)
            lobe(in: mask, x: 0, y: size.height * 0.70, width: depth + 4, height: size.height * 0.79)
            mask.stroke(shape.inset(by: 1.5).path(in: rect), with: .color(.white), lineWidth: 3)
        }
        light.fill(boundary, with: .conicGradient(
            bands,
            center: CGPoint(x: rect.midX, y: rect.midY),
            angle: .degrees(turns * 360 - 90),
        ))
    }

    private static let softLight = Gradient(colors: [.white.opacity(0.23), .clear])
    private static let unitCircle = Path(ellipseIn: CGRect(x: -1, y: -1, width: 2, height: 2))

    private static func lobe(in context: GraphicsContext, x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat) {
        var light = context
        light.translateBy(x: x, y: y)
        light.scaleBy(x: width, y: height)
        light.fill(unitCircle, with: .radialGradient(softLight, center: .zero, startRadius: 0, endRadius: 1))
    }
}
