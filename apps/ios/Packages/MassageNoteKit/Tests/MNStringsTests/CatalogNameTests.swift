@testable import MNStrings
import Testing

/// The first three tests port the catalog cases of `apps/web/lib/i18n.test.ts`. The web registers names from API
/// payloads and then translates them inside longer text; the app calls `catalogName` on the name itself, so each
/// case checks the name (for example "瑞典 · US$80" becomes the check that "瑞典" is "Swedish").
@Suite("catalogName")
struct CatalogNameTests {
    @Test func `automatically translates Chinese store-defined catalog names`() {
        inEnglish {
            #expect(MNStrings.catalogName("60分钟深层组织按摩") == "60-minute Deep Tissue Massage")
            #expect(MNStrings.catalogName("深层组织") == "Deep Tissue")
            #expect(MNStrings.catalogName("瑞典按摩") == "Swedish Massage")
            #expect(MNStrings.catalogName("瑞典") == "Swedish")
            #expect(MNStrings.catalogName("热石加项") == "Hot Stone Add-on")
            #expect(MNStrings.catalogName("热石") == "Hot Stone")
            #expect(MNStrings.catalogName("会员优惠") == "Member Discount")
            #expect(MNStrings.catalogName("会员折扣") == "Member Discount")
        }
    }

    @Test func `translates historical catalog snapshots but leaves store and employee names unchanged`() {
        inEnglish {
            #expect(MNStrings.catalogName("全身按摩") == "Full Body Massage")
            #expect(MNStrings.catalogName("全身") == "Full Body")
            #expect(MNStrings.catalogName("精油") == "Essential Oil")
            #expect(MNStrings.catalogName("新客优惠") == "New Customer Discount")
            #expect(MNStrings.catalogName("安心") == "安心")
        }
    }

    @Test func `translates the store's existing Chinese service aliases`() {
        inEnglish {
            #expect(MNStrings.catalogName("大身体") == "Large Body Massage")
            #expect(MNStrings.catalogName("小身体") == "Small Body Massage")
        }
    }

    // The cases below pin each branch of the port; expected values come from running the web function.

    @Test func `translates leading and trailing durations`() {
        inEnglish {
            #expect(MNStrings.catalogName("深层按摩 90分钟") == "90-minute Deep Tissue Massage")
            #expect(MNStrings.catalogName("90分 推拿") == "90-minute Tuina Massage")
            #expect(MNStrings.catalogName("豪华足疗 60分钟") == "60-minute Deluxe Foot Reflexology")
        }
    }

    @Test func `replaces separators and parts`() {
        inEnglish {
            #expect(MNStrings.catalogName("热石+精油") == "Hot Stone & Essential Oil")
            #expect(MNStrings.catalogName("肩颈和背部") == "Neck & Shoulders & Back")
            #expect(MNStrings.catalogName("泰式按摩/热石") == "Thai Massage & Hot Stone")
            #expect(MNStrings.catalogName("标准身体按摩") == "Standard Body Massage")
        }
    }

    @Test func `keeps the original when Chinese would remain`() {
        inEnglish {
            #expect(MNStrings.catalogName("自定义项目") == "自定义项目")
            #expect(MNStrings.catalogName("60分钟 Body") == "60分钟 Body")
            #expect(MNStrings.catalogName("Body") == "Body")
            #expect(MNStrings.catalogName(" Body ") == " Body ")
        }
    }

    @Test func `trims whitespace around translated names`() {
        inEnglish {
            #expect(MNStrings.catalogName(" 全身按摩 ") == "Full Body Massage")
        }
    }

    @Test func `keeps the name in Chinese`() {
        inChinese {
            #expect(MNStrings.catalogName("全身按摩") == "全身按摩")
        }
    }
}
