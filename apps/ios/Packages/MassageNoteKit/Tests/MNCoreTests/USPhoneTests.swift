import MNCore
import Testing

/// Ported from `apps/web/lib/login.test.ts` (the `normalizeUsPhoneDigits` case; the expired-credential
/// case belongs to MNAuth) plus the login form's `displayPhone` and `+1` rules.
@Suite("login recovery")
struct USPhoneTests {
    @Test
    func `accepts pasted US international numbers without dropping their last digit`() {
        #expect(USPhone.digits(from: "+1 (470) 123-4567") == "4701234567")
        #expect(USPhone.digits(from: "(470) 123-4567") == "4701234567")
    }

    @Test
    func `keeps at most ten digits and only drops a leading 1 from eleven`() {
        #expect(USPhone.digits(from: "47012345678") == "4701234567")
        #expect(USPhone.digits(from: "14701234567") == "4701234567")
        #expect(USPhone.digits(from: "1470") == "1470")
        #expect(USPhone.digits(from: "abc") == "")
        #expect(USPhone.digits(from: "４７０") == "")
    }

    @Test
    func `e164 needs exactly ten national digits`() {
        #expect(USPhone.e164("(470) 123-4567") == "+14701234567")
        #expect(USPhone.e164("+1 470 123 4567") == "+14701234567")
        #expect(USPhone.e164("470123456") == nil)
        #expect(USPhone.e164("") == nil)
    }

    @Test
    func `display formats while typing`() {
        #expect(USPhone.display("") == "")
        #expect(USPhone.display("470") == "470")
        #expect(USPhone.display("4701") == "(470) 1")
        #expect(USPhone.display("470123") == "(470) 123")
        #expect(USPhone.display("4701234") == "(470) 123-4")
        #expect(USPhone.display("7705750450") == "(770) 575-0450")
        #expect(USPhone.display("+17705750450") == "(770) 575-0450")
    }
}
