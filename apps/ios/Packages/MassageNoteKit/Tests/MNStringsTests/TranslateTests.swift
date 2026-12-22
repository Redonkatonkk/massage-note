import Foundation
@testable import MNStrings
import Testing

@Suite("tr and the English tables")
struct TranslateTests {
    @Test func `returns the key in Chinese`() {
        inChinese {
            #expect(tr("请求失败，请稍后重试") == "请求失败，请稍后重试")
            #expect(tr("没有英文的文案") == "没有英文的文案")
        }
    }

    @Test func `formats arguments in Chinese`() {
        inChinese {
            #expect(tr("共 %d 笔", 3) == "共 3 笔")
            #expect(tr("%@ 的记工", "Amy") == "Amy 的记工")
        }
    }

    @Test func `looks up the web table in English`() {
        inEnglish {
            #expect(tr("请求失败，请稍后重试") == "Request failed. Try again later.")
            #expect(tr("网络连接失败，请检查网络后重试") == "Network connection failed. Check your connection and try again.")
        }
    }

    @Test func `looks up the iOS-only table in English`() {
        inEnglish {
            #expect(tr("请先登录后再继续") == "Sign in to continue.")
        }
    }

    @Test func `falls back to Chinese without an English entry`() {
        inEnglish {
            #expect(tr("没有英文的文案") == "没有英文的文案")
            #expect(tr("共 %d 笔", 3) == "共 3 笔")
        }
    }

    @Test func `web table wins over iOS-only and empty values count as missing`() {
        let tables = TranslationTables(
            ui: ["保存": "Save"],
            iosOnly: ["保存": "Store", "取消": "Cancel", "待补": ""],
        )
        #expect(tables.english(for: "保存") == "Save")
        #expect(tables.english(for: "取消") == "Cancel")
        #expect(tables.english(for: "待补") == nil)
        #expect(tables.english(for: "没有") == nil)
    }

    @Test func `formats English with the same placeholders`() {
        let tables = TranslationTables(iosOnly: ["共 %d 笔": "%d records", "%@ 的 %d 笔": "%2$d records for %1$@"])
        #expect(MNStrings.translate("共 %d 笔", [3], language: .english, tables: tables) == "3 records")
        #expect(MNStrings.translate("%@ 的 %d 笔", ["Amy", 2], language: .english, tables: tables) == "2 records for Amy")
        #expect(MNStrings.translate("%@ 的 %d 笔", ["Amy", 2], language: .chinese, tables: tables) == "Amy 的 2 笔")
    }

    @Test func `keys without arguments are not formatted`() {
        let tables = TranslationTables(ui: ["满 100% 折扣": "100% discount"])
        #expect(MNStrings.translate("满 100% 折扣", [], language: .chinese, tables: tables) == "满 100% 折扣")
        #expect(MNStrings.translate("满 100% 折扣", [], language: .english, tables: tables) == "100% discount")
    }

    @Test func `language drives the API locale and formatter locale`() {
        inChinese {
            #expect(MNStrings.isChinese)
            #expect(MNStrings.apiLocale == "zh-CN")
            #expect(MNStrings.locale.language.languageCode == .chinese)
        }
        inEnglish {
            #expect(!MNStrings.isChinese)
            #expect(MNStrings.apiLocale == "en-US")
            #expect(MNStrings.locale.language.languageCode == .english)
        }
    }

    @Test func `bundled tables load`() {
        let tables = TranslationTables.bundled
        #expect(tables.ui["请求失败，请稍后重试"] == "Request failed. Try again later.")
        #expect(tables.apiErrors["INVALID_SESSION"] == "Your session expired. Sign in again.")
        #expect(tables.catalogNames["全身按摩"] == "Full Body Massage")
        #expect(tables.catalogParts.first?.zh == "深层组织")
        #expect(tables.catalogParts.first?.en == "Deep Tissue")
        #expect(tables.iosOnly["请先登录后再继续"] == "Sign in to continue.")
    }
}
