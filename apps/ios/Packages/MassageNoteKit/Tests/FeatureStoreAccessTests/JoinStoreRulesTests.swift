@testable import FeatureStoreAccess
import Foundation
import MNStrings
import Testing

/// The code field of apps/web/app/store-access-form.tsx and the contract's `storeCodeSchema` and
/// `createJoinRequestSchema` (packages/contracts/src/store.ts).
struct JoinStoreRulesTests {
    @Test func `the code field keeps six ASCII digits of whatever is typed or pasted`() {
        #expect(JoinStoreRules.codeDigits(from: "418203") == "418203")
        #expect(JoinStoreRules.codeDigits(from: " 41-82 03 ") == "418203")
        #expect(JoinStoreRules.codeDigits(from: "4182035") == "418203")
        #expect(JoinStoreRules.codeDigits(from: "code: 06a5x321") == "065321")
        // Full-width digits are not ASCII, as `\D` treats them on the web.
        #expect(JoinStoreRules.codeDigits(from: "４１８２０３").isEmpty)
    }

    @Test func `a store code is exactly six ASCII digits`() {
        #expect(JoinStoreRules.isValidCode("418203"))
        #expect(JoinStoreRules.isValidCode("065321"))
        #expect(!JoinStoreRules.isValidCode("41820"))
        #expect(!JoinStoreRules.isValidCode("4182031"))
        #expect(!JoinStoreRules.isValidCode("41820a"))
        #expect(!JoinStoreRules.isValidCode(""))
    }

    @Test func `a display name is trimmed and has 1 to 80 characters counted like JavaScript`() {
        #expect(JoinStoreRules.trimmedDisplayName("  Grace Wu \n") == "Grace Wu")
        #expect(JoinStoreRules.displayNameError("") == tr("店内显示名称不能为空"))
        #expect(JoinStoreRules.displayNameError("G") == nil)
        #expect(JoinStoreRules.displayNameError(String(repeating: "x", count: 80)) == nil)
        #expect(JoinStoreRules.displayNameError(String(repeating: "x", count: 81)) == tr("店内显示名称不能超过 %d 个字符", 80))
        // An emoji is two UTF-16 units, as zod's `.max(80)` counts it on the server.
        #expect(JoinStoreRules.displayNameError(String(repeating: "😀", count: 41)) != nil)
    }

    @Test func `the display name field keeps at most 80 characters as typed`() {
        #expect(JoinStoreRules.cappedDisplayName("Grace") == "Grace")
        #expect(JoinStoreRules.cappedDisplayName(String(repeating: "x", count: 81)) == String(repeating: "x", count: 80))
        // An emoji is two UTF-16 units; a cut name always passes `displayNameError`.
        let capped = JoinStoreRules.cappedDisplayName(String(repeating: "😀", count: 41))
        #expect(capped == String(repeating: "😀", count: 40))
        #expect(JoinStoreRules.displayNameError(capped) == nil)
    }
}
