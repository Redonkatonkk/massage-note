import Foundation

/// Translates a Chinese UI string. Chinese returns `zh` itself; English looks it up in
/// `ui.en.json`, then `ios-only.en.json`, and falls back to `zh` (tech spec 11.1).
/// Arguments use `String(format:)` placeholders, and the English value uses the same ones.
///
/// When every argument is an integer, English first looks up the formatted Chinese text itself, so a count has
/// its singular form as its own entry (`"1 笔": "1 record"` beside `"%d 笔": "%d records"`), as the web's
/// `DYNAMIC_TRANSLATIONS` match the rendered text.
///
///     tr("今日记工")
///     tr("共 %d 笔", count)
public func tr(_ zh: String, _ arguments: any CVarArg...) -> String {
    MNStrings.translate(zh, arguments)
}

/// The app's language and the translation helpers built on it.
public enum MNStrings {
    /// The two languages the app ships.
    enum Language: Sendable {
        case chinese
        case english
    }

    /// Replaces the system language inside `$languageOverride.withValue(_:operation:)`. Tests only;
    /// a task-local keeps parallel tests apart.
    @TaskLocal static var languageOverride: Language?

    /// Read once: changing the app language in Settings relaunches the app (tech spec 11.4).
    static let systemLanguage: Language =
        (Bundle.main.preferredLocalizations.first ?? "zh").hasPrefix("zh") ? .chinese : .english

    static var language: Language { languageOverride ?? systemLanguage }

    /// True when the app runs in Chinese (`Bundle.main.preferredLocalizations.first` starts with `zh`).
    public static var isChinese: Bool { language == .chinese }

    /// `zh-CN` or `en-US`: the `Accept-Language` header and the `locale` sent to the assistant.
    public static var apiLocale: String { isChinese ? "zh-CN" : "en-US" }

    /// The locale for date and number formatters (tech spec 11.5). Money stays in dollars either way.
    public static var locale: Locale { Locale(identifier: apiLocale) }

    static func translate(
        _ zh: String,
        _ arguments: [any CVarArg],
        language: Language = MNStrings.language,
        tables: TranslationTables = .bundled,
    ) -> String {
        guard language == .english else {
            return arguments.isEmpty ? zh : String(format: zh, arguments: arguments)
        }
        guard !arguments.isEmpty else { return tables.english(for: zh) ?? zh }
        // Only integer arguments: a text argument could turn the key into an unrelated entry ("%@" → "保存").
        if arguments.allSatisfy({ $0 is any BinaryInteger }),
           let rendered = tables.english(for: String(format: zh, arguments: arguments)) {
            return rendered
        }
        return String(format: tables.english(for: zh) ?? zh, arguments: arguments)
    }
}
