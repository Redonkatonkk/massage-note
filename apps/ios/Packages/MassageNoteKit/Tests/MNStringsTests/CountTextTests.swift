import Foundation
@testable import MNStrings
import Testing

/// Singular count texts and the English shared with the web (review finding str-plural-and-web-divergence).
@Suite("Counts and wording shared with the web")
struct CountTextTests {
    @Test func `integer arguments look up the formatted text first`() {
        let tables = TranslationTables(iosOnly: ["%d 笔": "%d records", "1 笔": "1 record"])
        #expect(MNStrings.translate("%d 笔", [1], language: .english, tables: tables) == "1 record")
        #expect(MNStrings.translate("%d 笔", [0], language: .english, tables: tables) == "0 records")
        #expect(MNStrings.translate("%d 笔", [3], language: .english, tables: tables) == "3 records")
        #expect(MNStrings.translate("%d 笔", [1], language: .chinese, tables: tables) == "1 笔")
    }

    @Test func `a text argument never turns the key into another entry`() {
        let tables = TranslationTables(ui: ["保存": "Save"], iosOnly: ["%@": "<%@>", "%@ 的 %d 笔": "%2$d records for %1$@"])
        #expect(MNStrings.translate("%@", ["保存"], language: .english, tables: tables) == "<保存>")
        #expect(MNStrings.translate("%@ 的 %d 笔", ["保存", 1], language: .english, tables: tables) == "1 records for 保存")
    }

    @Test(arguments: [
        ("%d 笔", "1 record", "2 records"),
        ("%d 条记工", "1 record", "2 records"),
        ("%d 单", "1 record", "2 records"),
        ("%d 位", "1 customer", "2 customers"),
        ("%d 次购买", "1 purchase", "2 purchases"),
        ("%d 张礼物卡", "1 gift card", "2 gift cards"),
        ("较前 %d 天", "vs. prior day", "vs. prior 2 days"),
        ("已日结 %d 天", "1 closed day", "2 closed days"),
        (
            "还有 %d 笔待结账，结清后可日结。",
            "1 record still awaits checkout. Check it out to close the day.",
            "2 records still await checkout. Check them out to close the day.",
        ),
        (
            "还有 %d 项检查未通过，处理后可日结。",
            "1 check has not passed. Resolve it to close the day.",
            "2 checks have not passed. Resolve them to close the day.",
        ),
    ])
    func `bundled counts have a singular`(key: String, one: String, two: String) {
        inEnglish {
            #expect(tr(key, 1) == one)
            #expect(tr(key, 2) == two)
        }
        inChinese {
            #expect(tr(key, 1) == String(format: key, 1))
        }
    }

    /// The web's English for the same Chinese: `monthly-summary-dashboard.tsx` (inline `t()`) and
    /// `DYNAMIC_TRANSLATIONS` in `apps/web/lib/i18n.ts`.
    @Test func `labels the web also shows use the web's English`() {
        inEnglish {
            #expect(tr("店长记工收入") == "Owner service earnings")
            #expect(tr("经理记工收入") == "Manager service earnings")
            #expect(tr("平均每单收入") == "Average income per order")
            #expect(tr("日均营业额（已日结）") == "Avg. revenue per closed day")
            #expect(tr("已移除 %@ 的当天上班记录", "Mei") == "Removed today’s attendance for Mei")
            #expect(tr("额外项目“%@”提成", "Hot Stone") == "Hot Stone add-on commission")
            #expect(tr("额外项目“%@”金额", "Hot Stone") == "Hot Stone add-on amount")
            // The narrow duration tiles keep the short unit.
            #expect(tr("%d 分钟", 60) == "60 min")
        }
    }
}
