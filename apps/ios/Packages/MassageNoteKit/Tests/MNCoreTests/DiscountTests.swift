import MNCore
import Testing

/// Ported from `packages/domain/test/discount.test.ts` (the `parseDiscountInput` cases; the discount
/// calculations stay on the server, tech spec 1).
@Suite("记工百分比折扣")
struct DiscountTests {
    /// Web case: 支持金额、半角/全角百分号和两位小数
    @Test
    func `accepts amounts, half- and full-width percent signs and two decimals`() throws {
        #expect(try parseDiscountInput("10.25") == .amount(1025))
        #expect(try parseDiscountInput(" 12.25% ") == .rate(basisPoints: 1225))
        #expect(try parseDiscountInput("10 ％").rateBps == 1000)
        #expect(try parseDiscountInput("0%").rateBps == 0)
        #expect(try parseDiscountInput("100%").rateBps == 10000)
    }

    /// Web case: 拒绝无效输入
    @Test(arguments: ["", "%", "-1%", "100.01%", "10%%", "NaN", "1.234%", "9007199254740992"])
    func `rejects invalid input`(value: String) {
        #expect(throws: DiscountInputError.self) { try parseDiscountInput(value) }
    }

    @Test
    func `format errors and range errors are told apart like the web's two messages`() {
        #expect(throws: DiscountInputError.invalidFormat) { try parseDiscountInput("1.234%") }
        #expect(throws: DiscountInputError.outOfRange) { try parseDiscountInput("100.01%") }
        #expect(throws: DiscountInputError.outOfRange) { try parseDiscountInput("9007199254740992") }
        #expect(throws: DiscountInputError.outOfRange) { try parseDiscountInput(String(repeating: "9", count: 30)) }
        #expect(throws: DiscountInputError.outOfRange) { try parseDiscountInput("92233720368547758.99") }
    }

    @Test
    func `request fields: an amount has no rate, a rate has a zero amount`() throws {
        let amount = try parseDiscountInput("5")
        #expect(amount.amountCents == 500)
        #expect(amount.rateBps == nil)
        let rate = try parseDiscountInput("7.5%")
        #expect(rate.amountCents == 0)
        #expect(rate.rateBps == 750)
        #expect(try parseDiscountInput("90071992547409.91") == .amount(Money.maxSafeCents))
    }
}
