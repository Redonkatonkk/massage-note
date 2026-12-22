import Foundation

/// The English tables in `Resources/`, read once from `Bundle.module`.
/// `scripts/export-web-i18n.mjs` generates all of them except `ios-only.en.json`, which is hand-written.
struct TranslationTables: Sendable {
    /// Web UI strings the app uses and messages the servers send (`ui.en.json`), keyed by the Chinese text.
    var ui: [String: String]
    /// Strings the web table does not have (`ios-only.en.json`). Empty values mean "not translated yet".
    var iosOnly: [String: String]
    /// API error code → English (`api-errors.en.json`, from `API_ERROR_ENGLISH`).
    var apiErrors: [String: String]
    /// Whole catalog names (`catalog-names.en.json`, from `CATALOG_NAME_TRANSLATIONS`).
    var catalogNames: [String: String]
    /// Catalog name parts in replacement order (`catalog-parts.en.json`, from `CATALOG_NAME_PARTS`).
    var catalogParts: [(zh: String, en: String)]

    static let bundled = TranslationTables(bundle: .module)

    init(
        ui: [String: String] = [:],
        iosOnly: [String: String] = [:],
        apiErrors: [String: String] = [:],
        catalogNames: [String: String] = [:],
        catalogParts: [(zh: String, en: String)] = [],
    ) {
        self.ui = ui
        self.iosOnly = iosOnly
        self.apiErrors = apiErrors
        self.catalogNames = catalogNames
        self.catalogParts = catalogParts
    }

    init(bundle: Bundle) {
        self.init(
            ui: Self.load("ui.en", from: bundle) ?? [:],
            iosOnly: Self.load("ios-only.en", from: bundle) ?? [:],
            apiErrors: Self.load("api-errors.en", from: bundle) ?? [:],
            catalogNames: Self.load("catalog-names.en", from: bundle) ?? [:],
            catalogParts: (Self.load("catalog-parts.en", from: bundle) as [[String]]?)?
                .compactMap { pair in pair.count == 2 ? (zh: pair[0], en: pair[1]) : nil } ?? [],
        )
    }

    /// The English for a Chinese UI string: `ui.en.json` first, then `ios-only.en.json`. Nil when neither has a
    /// non-empty value.
    func english(for zh: String) -> String? {
        if let value = ui[zh], !value.isEmpty { return value }
        if let value = iosOnly[zh], !value.isEmpty { return value }
        return nil
    }

    private static func load<Table: Decodable>(_ name: String, from bundle: Bundle) -> Table? {
        guard let url = bundle.url(forResource: name, withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let table = try? JSONDecoder().decode(Table.self, from: data)
        else {
            assertionFailure("MNStrings: \(name).json is missing or malformed")
            return nil
        }
        return table
    }
}
