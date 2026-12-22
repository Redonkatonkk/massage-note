import MNCore
import Testing

/// Ported from `apps/web/lib/money.test.ts` (describe 页面金额格式), plus grouping and trimming checks.
@Suite("页面金额格式")
struct MoneyTests {
    /// Web case: 中英文概览都不显示美元小数位
    @Test
    func `overview amounts show whole dollars in both languages`() {
        #expect(Money.usd(0) == "$0")
        #expect(Money.usd(-12350) == "-$124")
        #expect(Money.usd(-40) == "$0")
        #expect(Money.usd(-50) == "-$1")
        #expect(Money.usd(12300) == "$123")
        #expect(Money.usd(12345) == "$123")
        #expect(Money.usd(12350) == "$124")
        // The web's en-US case gives the same text: the format does not depend on the language.
    }

    @Test
    func `preserves cents up to the JSON safe integer limit`() {
        for amount in [0, 1, 10, 29, 100, Money.maxSafeCents - 1, Money.maxSafeCents] {
            #expect(Money.parse(Money.inputText(amount)) == amount)
        }
        #expect(Money.usdPrecise(Money.maxSafeCents - 1) == "$90,071,992,547,409.90")
        #expect(Money.usdPrecise(-Money.maxSafeCents) == "-$90,071,992,547,409.91")
        #expect(Money.usdPrecise(-1) == "-$0.01")
        // The web also checks that `cents()` throws for these; the app only has `parse`.
        for value in ["90071992547409.92", "-1", "1.456", "", "1e2", "."] {
            #expect(Money.parse(value) == nil, "\(value)")
        }
    }

    /// Web case: 工资结算金额保留真实美分
    @Test
    func `payroll amounts keep real cents`() {
        #expect(Money.usdPrecise(0) == "$0.00")
        #expect(Money.usdPrecise(-12345) == "-$123.45")
        #expect(Money.usdPrecise(12300) == "$123.00")
        #expect(Money.usdPrecise(12345) == "$123.45")
        #expect(Money.usdPrecise(12350) == "$123.50")
    }

    /// Web case: 卡片上的无货币符号金额同样显示为整数
    @Test
    func `chip amounts without a currency sign are whole numbers too`() {
        #expect(Money.wholeDollars(3000) == "30")
        #expect(Money.wholeDollars(3050) == "31")
        #expect(Money.wholeDollars(-3050) == "-31")
    }

    /// Web case: 编辑框去掉无意义的零但保留真实美分
    @Test
    func `input text drops meaningless zeros but keeps real cents`() {
        #expect(Money.inputText(nil) == "")
        #expect(Money.inputText(8000) == "80")
        #expect(Money.inputText(8050) == "80.5")
        #expect(Money.inputText(-125) == "-1.25")
    }

    @Test
    func `thousands separators, sub-dollar values and whole-dollar ends`() {
        #expect(Money.usd(123_456_789) == "$1,234,568")
        #expect(Money.usd(99999) == "$1,000")
        #expect(Money.usdPrecise(100_000) == "$1,000.00")
        #expect(Money.usdPrecise(5) == "$0.05")
        #expect(Money.wholeDollars(123_456_700) == "1234567")
        #expect(Money.wholeDollars(-49) == "0")
        #expect(Money.inputText(0) == "0")
        #expect(Money.inputText(1) == "0.01")
        #expect(Money.inputText(10) == "0.1")
        #expect(Money.inputText(2000) == "20")
    }

    @Test
    func `parse joins digits as text and trims whitespace`() {
        #expect(Money.parse(" 12.5 ") == 1250)
        #expect(Money.parse("1.") == 100)
        #expect(Money.parse("007") == 700)
        #expect(Money.parse("0.07") == 7)
        #expect(Money.parse("1,000") == nil)
        #expect(Money.parse("$5") == nil)
        #expect(Money.parse(".5") == nil)
        #expect(Money.parse("１２") == nil)
        #expect(Money.parse(String(repeating: "9", count: 40)) == nil)
    }
}
