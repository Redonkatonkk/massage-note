import MNDesignSystem
import SwiftUI

public extension View {
    /// Makes this record chip or card the source of the zoom into the record (`.matchedTransitionSource`,
    /// design doc 4.6), clipped to the card's corners. The destination uses `.zoomTransition(sourceID:in:)`
    /// (MNDesignSystem) with the same `id` and namespace, which also handles Reduce Motion.
    func recordZoomSource(id: some Hashable, in namespace: Namespace.ID) -> some View {
        matchedTransitionSource(id: id, in: namespace) { source in
            source.clipShape(RoundedRectangle(cornerRadius: MNRadius.card))
        }
    }
}
