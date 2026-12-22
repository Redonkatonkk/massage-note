import Foundation

/// What the web's reply renderer drops before display, done on the text because MarkdownUI has no node hooks:
/// raw HTML tags and comments (`skipHtml`; MarkdownUI would print them as text) and images, replaced by their alt
/// text (the web's `img` component). Code spans and fenced code blocks are left exactly as written.
nonisolated enum MarkdownSanitizer {
    static func sanitize(_ markdown: String) -> String {
        var fence: (marker: Character, length: Int)?
        var lines: [String] = []
        for line in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            let text = String(line)
            if let opening = fenceMarker(text) {
                if let open = fence {
                    if opening.marker == open.marker, opening.length >= open.length { fence = nil }
                } else {
                    fence = opening
                }
                lines.append(text)
            } else if fence != nil {
                lines.append(text)
            } else {
                lines.append(sanitizeLine(text))
            }
        }
        return lines.joined(separator: "\n")
    }

    /// A line that opens or closes a fenced code block: up to three spaces, then three or more backticks or tildes.
    private static func fenceMarker(_ line: String) -> (marker: Character, length: Int)? {
        let indent = line.prefix { $0 == " " }
        guard indent.count <= 3, let marker = line.dropFirst(indent.count).first, marker == "`" || marker == "~" else { return nil }
        let length = line.dropFirst(indent.count).prefix { $0 == marker }.count
        return length >= 3 ? (marker, length) : nil
    }

    /// Cleans the parts of a line outside inline code spans.
    private static func sanitizeLine(_ line: String) -> String {
        var result = ""
        var plain = ""
        var index = line.startIndex
        while index < line.endIndex {
            guard line[index] == "`" else {
                plain.append(line[index])
                index = line.index(after: index)
                continue
            }
            let run = line[index...].prefix { $0 == "`" }
            let afterOpening = line.index(index, offsetBy: run.count)
            if let closing = closingRun(in: line, from: afterOpening, length: run.count) {
                result += cleanText(plain)
                plain = ""
                result += line[index ..< closing]
                index = closing
            } else {
                plain += run
                index = afterOpening
            }
        }
        return result + cleanText(plain)
    }

    /// The end of the backtick run of exactly `length` that closes a code span opened before `start`.
    private static func closingRun(in line: String, from start: String.Index, length: Int) -> String.Index? {
        var index = start
        while index < line.endIndex {
            if line[index] == "`" {
                let run = line[index...].prefix { $0 == "`" }
                let end = line.index(index, offsetBy: run.count)
                if run.count == length { return end }
                index = end
            } else {
                index = line.index(after: index)
            }
        }
        return nil
    }

    /// Images become their alt text; HTML comments and tags go. `<https://…>` autolinks are not tags and stay.
    private static func cleanText(_ text: String) -> String {
        text
            .replacing(#/!\[([^\]]*)\]\([^)]*\)/#) { String($0.output.1) }
            .replacing(#/<!--.*?-->/#, with: "")
            .replacing(#/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/#, with: "")
    }
}
