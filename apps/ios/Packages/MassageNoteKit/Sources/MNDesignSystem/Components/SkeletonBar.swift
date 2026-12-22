import SwiftUI

/// A gray bar one text line tall, for loading layouts that have no sample text to redact (design doc
/// 5.1: frame and labels first, gray bars where numbers go, no jump when data arrives). Where real or
/// sample text exists, prefer `.redacted(reason: .placeholder)`; labels in this module stay unredacted.
/// The height follows `font`, so it scales with Dynamic Type. Hidden from VoiceOver; the loading
/// container announces the state.
public struct SkeletonBar: View {
    private let font: Font
    private let characters: Int?

    /// - Parameters:
    ///   - font: the text style the bar stands in for.
    ///   - characters: width in digits of that font, e.g. `6` for `$1,234`; `nil` fills the width.
    public init(font: Font = MNFont.body, characters: Int? = nil) {
        self.font = font
        self.characters = characters
    }

    public var body: some View {
        Text(verbatim: String(repeating: "0", count: max(characters ?? 1, 1)))
            .font(font)
            .monospacedDigit()
            .hidden()
            .frame(maxWidth: characters == nil ? .infinity : nil, alignment: .leading)
            .background(MNColor.raised, in: .rect(cornerRadius: MNRadius.chip))
            .accessibilityHidden(true)
    }
}

#Preview("SkeletonBar") {
    Panel("平均营业额") {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            SkeletonBar(font: MNFont.label, characters: 6)
            SkeletonBar(font: MNFont.summary, characters: 8)
            SkeletonBar()
        }
        .padding([.horizontal, .bottom], MNSpace.panel)
    }
    .padding(MNSpace.page)
    .background(MNColor.ground)
}
