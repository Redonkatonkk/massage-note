import SwiftUI

/// Keep the card in its final slot while the sheet dismisses, even if the write finishes first.
struct QuickRecordCardEntrance: ViewModifier {
    let itemID: String
    let arrival: QuickRecordArrival?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let waiting = arrival?.id == itemID && arrival?.waitsForSheet == true
        content
            .opacity(waiting ? 0 : 1)
            .scaleEffect(waiting && !reduceMotion ? 0.9 : 1, anchor: .leading)
            .offset(x: waiting && !reduceMotion ? -16 : 0, y: waiting && !reduceMotion ? 8 : 0)
            .animation(reduceMotion ? .easeOut(duration: 0.15) : .spring(duration: 0.36, bounce: 0.18), value: waiting)
            .allowsHitTesting(!waiting)
            .accessibilityHidden(waiting)
    }
}
