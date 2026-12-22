import Foundation
import MNCore
import MNStrings

/// The client-side checks of the join form: the code field of apps/web/app/store-access-form.tsx and the contract's
/// `storeCodeSchema` and `createJoinRequestSchema` (packages/contracts/src/store.ts). The server checks again; these
/// only keep a request that cannot pass from being sent.
enum JoinStoreRules {
    /// A store code is six ASCII digits (`storeCodeSchema`).
    static let codeLength = 6
    /// Longest display name after trimming (`createJoinRequestSchema`, `.max(80)`).
    static let displayNameMaxLength = 80

    /// What the code field keeps of typed or pasted text: ASCII digits, at most six (the web's
    /// `value.replace(/\D/g, "").slice(0, 6)`).
    static func codeDigits(from text: String) -> String {
        String(String(text.unicodeScalars.filter { ("0" ... "9").contains($0) }).prefix(codeLength))
    }

    /// `^\d{6}$`.
    static func isValidCode(_ code: String) -> Bool {
        code.utf8.count == codeLength && code.utf8.allSatisfy { (UInt8(ascii: "0") ... UInt8(ascii: "9")).contains($0) }
    }

    /// The display name field keeps at most 80 UTF-16 units as typed (the web's `maxLength={80}`).
    static func cappedDisplayName(_ text: String) -> String {
        text.limited(toUTF16: displayNameMaxLength)
    }

    /// The name as sent: trimmed, like zod's `.trim()`.
    static func trimmedDisplayName(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Why a trimmed display name cannot be sent, or nil. The length counts UTF-16 units, as zod's `.max(80)` does.
    static func displayNameError(_ trimmed: String) -> String? {
        if trimmed.isEmpty { return tr("店内显示名称不能为空") }
        if trimmed.utf16.count > displayNameMaxLength { return tr("店内显示名称不能超过 %d 个字符", displayNameMaxLength) }
        return nil
    }
}
