import SwiftUI

public extension View {
    /// The record chip → detail zoom (`.navigationTransition(.zoom)`, design doc 4.6). With Reduce Motion
    /// on it falls back to the system's standard transition (tech spec 10.5). Pair it with
    /// `.matchedTransitionSource(id:in:)` on the source view.
    func zoomTransition(sourceID: some Hashable, in namespace: Namespace.ID) -> some View {
        modifier(ZoomTransitionModifier(sourceID: AnyHashable(sourceID), namespace: namespace))
    }
}

private struct ZoomTransitionModifier: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let sourceID: AnyHashable
    let namespace: Namespace.ID

    func body(content: Content) -> some View {
        if reduceMotion {
            content.navigationTransition(.automatic)
        } else {
            content.navigationTransition(.zoom(sourceID: sourceID, in: namespace))
        }
    }
}

#Preview("zoomTransition") {
    @Previewable @Namespace var zoom
    NavigationStack {
        NavigationLink {
            Text(verbatim: "记工详情")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(MNColor.ground)
                .zoomTransition(sourceID: "record", in: zoom)
        } label: {
            Text(verbatim: "大身体")
                .font(MNFont.body.weight(.semibold))
                .padding(MNSpace.item)
                .frame(width: MNSize.chipWidth, height: MNSize.chipHeight, alignment: .topLeading)
                .background(MNColor.surface, in: .rect(cornerRadius: MNRadius.card))
                .shadow(.chip)
                .matchedTransitionSource(id: "record", in: zoom)
        }
        .buttonStyle(.plain)
        .padding(MNSpace.panel)
        .background(MNColor.raised)
    }
}
