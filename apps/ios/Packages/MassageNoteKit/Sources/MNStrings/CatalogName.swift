import Foundation

extension MNStrings {
    /// A service item, add-on or discount name. Chinese returns `name`; English translates known names and
    /// common parts, and keeps the original when any Chinese would remain (tech spec 11.3).
    public static func catalogName(_ name: String) -> String {
        guard !isChinese else { return name }
        return englishCatalogName(name, tables: .bundled)
    }

    /// The English catalog name, or `name` unchanged when there is none.
    static func englishCatalogName(_ name: String, tables: TranslationTables) -> String {
        let source = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let translated = automaticCatalogName(source, tables: tables)
        return translated == source ? name : translated
    }

    /// Port of `automaticCatalogNameTranslation` in `apps/web/lib/i18n.ts`: the whole-name table, then
    /// "60分钟 X" / "X 60分钟", then part replacement.
    private static func automaticCatalogName(_ value: String, tables: TranslationTables) -> String {
        let source = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard containsHan(source) else { return source }
        if let exact = tables.catalogNames[source] { return exact }

        if let match = source.wholeMatch(of: #/([0-9]+)\s*(?:分钟|分)\s*(.+)/#) {
            let rest = String(match.2)
            let translated = automaticCatalogName(rest, tables: tables)
            if translated != rest { return "\(match.1)-minute \(translated)" }
        }
        if let match = source.wholeMatch(of: #/(.+?)\s*([0-9]+)\s*(?:分钟|分)/#) {
            let rest = String(match.1)
            let translated = automaticCatalogName(rest, tables: tables)
            if translated != rest { return "\(match.2)-minute \(translated)" }
        }

        var translated = source.reduce(into: "") { result, character in
            result += catalogSeparators.contains(character) ? " & " : String(character)
        }
        for part in tables.catalogParts {
            translated = translated.replacingOccurrences(of: part.zh, with: " \(part.en) ")
        }
        translated = translated.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return containsHan(translated) ? source : translated
    }

    /// `[+、／/]|和|与` in the web code: each becomes " & ".
    private static let catalogSeparators: Set<Character> = ["+", "、", "／", "/", "和", "与"]

    private static func containsHan(_ text: String) -> Bool {
        text.contains(#/\p{Script=Han}/#)
    }
}
