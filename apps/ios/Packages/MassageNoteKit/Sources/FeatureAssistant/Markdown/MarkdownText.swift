import MarkdownUI
import MNDesignSystem
import MNStrings
import SwiftUI
import UIKit

/// An assistant answer rendered from Markdown (tech spec 9.12). The only file that imports MarkdownUI
/// (tech spec 3.1), so the library can be replaced here alone.
///
/// Like the web's reply (`react-markdown` with `remark-gfm`, `remark-breaks` and `skipHtml`): GitHub tables, a single
/// line break is a break, raw HTML is dropped and an image shows its alt text (`MarkdownSanitizer`). A table
/// scrolls sideways inside the answer instead of squeezing its columns. Relative links resolve against the web site.
struct MarkdownText: View {
    let markdown: String
    var baseURL: URL?

    var body: some View {
        Markdown(MarkdownSanitizer.sanitize(markdown), baseURL: baseURL)
            .markdownTheme(.assistant)
            .markdownSoftBreakMode(.lineBreak)
            .markdownImageProvider(NoImages())
            .markdownInlineImageProvider(NoImages())
            .textSelection(.enabled)
    }
}

/// Images are never loaded: the sanitizer already turned inline images into their alt text, and a reference-style
/// image left over draws nothing (the App fetches nothing an answer points at).
private nonisolated struct NoImages: ImageProvider, InlineImageProvider {
    struct Skipped: Error {}

    func makeImage(url _: URL?) -> some View {
        EmptyView()
    }

    func image(with _: URL, label _: String) async throws -> Image {
        throw Skipped()
    }
}

extension Theme {
    /// The design system's type and colors (tech spec 10): body text at `MNFont.body`'s size, scaled with Dynamic
    /// Type by `Markdown`, headings and table headers semibold, tables with hairlines.
    static var assistant: Theme {
        Theme()
            .text {
                ForegroundColor(MNColor.text)
                FontSize(MarkdownMetrics.bodySize)
            }
            .code {
                FontFamilyVariant(.monospaced)
                BackgroundColor(MNColor.raised)
            }
            .strong { FontWeight(.semibold) }
            .link { UnderlineStyle(.single) }
            .heading1 { heading($0) }
            .heading2 { heading($0) }
            .heading3 { heading($0) }
            .heading4 { heading($0) }
            .heading5 { heading($0) }
            .heading6 { heading($0) }
            .paragraph { configuration in
                configuration.label
                    .fixedSize(horizontal: false, vertical: true)
                    .relativeLineSpacing(.em(0.15))
                    .markdownMargin(top: 0, bottom: MNSpace.item)
            }
            .listItem { configuration in
                configuration.label.markdownMargin(top: MNSpace.tight, bottom: nil)
            }
            .blockquote { configuration in
                configuration.label
                    .markdownTextStyle { ForegroundColor(MNColor.muted) }
                    .padding(.leading, MNSpace.panel)
                    .overlay(alignment: .leading) { Hairline(.vertical, color: MNColor.control) }
                    .markdownMargin(top: 0, bottom: MNSpace.item)
            }
            .codeBlock { configuration in
                ScrollView(.horizontal) {
                    configuration.label
                        .fixedSize(horizontal: false, vertical: true)
                        .markdownTextStyle { FontFamilyVariant(.monospaced) }
                        .padding(MNSpace.item)
                }
                .background(MNColor.raised, in: .rect(cornerRadius: MNRadius.control))
                .markdownMargin(top: 0, bottom: MNSpace.item)
            }
            .table { configuration in
                ScrollView(.horizontal) {
                    configuration.label
                        .fixedSize(horizontal: false, vertical: true)
                        .markdownTableBorderStyle(.init(color: MNColor.rule))
                        .markdownTableBackgroundStyle(.alternatingRows(MNColor.surface, MNColor.ground, header: MNColor.raised))
                }
                .accessibilityLabel(Text(tr("回复表格")))
                .markdownMargin(top: 0, bottom: MNSpace.item)
            }
            .tableCell { configuration in
                configuration.label
                    .markdownTextStyle {
                        FontDigitVariant(.monospaced)
                        if configuration.row == 0 { FontWeight(.semibold) }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, MNSpace.item)
                    .padding(.vertical, MNSpace.tight)
            }
            .thematicBreak {
                Hairline().markdownMargin(top: MNSpace.item, bottom: MNSpace.item)
            }
    }

    private static func heading(_ configuration: BlockConfiguration) -> some View {
        configuration.label
            .markdownTextStyle { FontWeight(.semibold) }
            .markdownMargin(top: MNSpace.item, bottom: MNSpace.tight)
    }
}

/// The text size MarkdownUI starts from: `MNFont.body` (subheadline) at the default content size. `Markdown` scales
/// it with the user's text size.
enum MarkdownMetrics {
    static let bodySize = UIFont.preferredFont(
        forTextStyle: .subheadline,
        compatibleWith: UITraitCollection(preferredContentSizeCategory: .large),
    ).pointSize
}
