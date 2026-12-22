import MNCore
import Testing

struct TextLimitTests {
    @Test func `text within the limit is unchanged`() {
        #expect("Mei".limited(toUTF16: 3) == "Mei")
        #expect("".limited(toUTF16: 0) == "")
    }

    @Test func `the limit counts UTF-16 units and never splits a character`() {
        #expect("abcd".limited(toUTF16: 3) == "abc")
        #expect("大身体足疗".limited(toUTF16: 3) == "大身体")
        // The family emoji is one character of 11 units.
        let family = "👨‍👩‍👧‍👦"
        #expect(family.utf16.count == 11)
        #expect("a\(family)".limited(toUTF16: 11) == "a")
        #expect("a\(family)b".limited(toUTF16: 12) == "a\(family)")
    }
}
