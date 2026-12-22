import SwiftUI

/// Equal-width columns of fields, 12 apart (`.grid2`); one column at accessibility text sizes.
///
///     FieldGrid {
///         LabeledField(tr("刷卡大费")) { … }
///         LabeledField(tr("现金大费")) { … }
///     }
public struct FieldGrid<Content: View>: View {
    private let content: Content

    public init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    public var body: some View {
        AdaptiveStack(alignment: .top, spacing: MNSpace.panel) {
            ForEach(subviews: content) { subview in
                subview.frame(maxWidth: .infinity, alignment: .topLeading)
            }
        }
    }
}

#Preview("FieldGrid") {
    VStack(spacing: MNSpace.panel) {
        FieldGrid {
            Text(verbatim: "刷卡大费").frame(maxWidth: .infinity, minHeight: MNSize.touch).background(MNColor.raised)
            Text(verbatim: "现金大费").frame(maxWidth: .infinity, minHeight: MNSize.touch).background(MNColor.raised)
        }
        FieldGrid {
            Text(verbatim: "刷卡大费").frame(maxWidth: .infinity, minHeight: MNSize.touch).background(MNColor.raised)
            Text(verbatim: "现金大费").frame(maxWidth: .infinity, minHeight: MNSize.touch).background(MNColor.raised)
        }
        .dynamicTypeSize(.accessibility2)
    }
    .padding()
}
