import MNCore
import Testing

@Suite("GiftCardIdentity (contracts/gift-card.ts, web lib/gift-card.test.ts)")
struct GiftCardIdentityTests {
    @Test func `four digits are a serial number, anything else non-blank is a username`() {
        #expect(GiftCardIdentity(" 1001 ") == .serialNumber("1001"))
        #expect(GiftCardIdentity("0012") == .serialNumber("0012"))
        #expect(GiftCardIdentity("001001") == .username("001001"))
        #expect(GiftCardIdentity("GC-VIP-8") == .username("GC-VIP-8"))
        #expect(GiftCardIdentity("１２３４") == .username("１２３４"))
        #expect(GiftCardIdentity("   ") == .empty)
        #expect(GiftCardIdentity.isUsername("amy") && !GiftCardIdentity.isUsername("1234") && !GiftCardIdentity.isUsername(" "))
    }

    /// 礼物卡销售序列号 › 用户名始终作为文本提交，纯数字前导零不参与自动分配
    @Test func `a username is sent as typed, and leading zeros never mean automatic numbering`() throws {
        #expect(try giftCardSerialNumberForCreate(" 001001 ", wasEdited: false) == "001001")
        #expect(throws: GiftCardIdentityError.missing) { try giftCardSerialNumberForCreate(" ", wasEdited: false) }
    }

    /// 未修改系统建议号码时交由服务端并发安全地自动分配
    @Test func `an untouched suggested number lets the server assign one`() throws {
        #expect(try giftCardSerialNumberForCreate("1001", wasEdited: false) == nil)
    }

    /// 提交去除首尾空白的自定义号码，并拒绝空号码
    @Test func `a custom number is trimmed, and a blank one is refused`() throws {
        #expect(try giftCardSerialNumberForCreate(" GC-VIP-8 ", wasEdited: true) == "GC-VIP-8")
        #expect(try giftCardSerialNumberForCreate(" 0012 ", wasEdited: true) == "0012")
        #expect(throws: GiftCardIdentityError.missing) { try giftCardSerialNumberForCreate("  ", wasEdited: true) }
    }
}
