/// US phone numbers, the only kind the product accepts: `+1` and ten digits (tech spec 6.4).
/// Ported from `apps/web/lib/login.ts` (`normalizeUsPhoneDigits`) and the login form's `displayPhone`.
public enum USPhone {
    /// The national digits of typed or pasted text: non-digits removed, a leading `1` dropped from
    /// eleven digits, at most ten kept. `+1 (470) 123-4567` → `4701234567`.
    public static func digits(from text: String) -> String {
        let digits = String(text.unicodeScalars.filter { ("0" ... "9").contains($0) })
        let national = digits.count == 11 && digits.hasPrefix("1") ? String(digits.dropFirst()) : digits
        return String(national.prefix(10))
    }

    /// `+1` and the ten national digits of `text`, or nil when `text` does not hold ten digits.
    public static func e164(_ text: String) -> String? {
        let national = digits(from: text)
        return national.count == 10 ? "+1" + national : nil
    }

    /// The digits of `text` formatted as they are typed: `470`, `(470) 123`, `(470) 123-4567`.
    /// Also accepts an E.164 number from the server.
    public static func display(_ text: String) -> String {
        let national = Array(digits(from: text))
        switch national.count {
        case 0 ... 3:
            return String(national)
        case 4 ... 6:
            return "(" + String(national[0 ..< 3]) + ") " + String(national[3...])
        default:
            return "(" + String(national[0 ..< 3]) + ") " + String(national[3 ..< 6]) + "-" + String(national[6...])
        }
    }
}
