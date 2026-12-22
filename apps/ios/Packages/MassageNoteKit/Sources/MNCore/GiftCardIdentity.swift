import Foundation

/// What a gift card identifier is (port of `isGiftCardSerialNumber` / `isGiftCardUsername` in
/// `packages/contracts/src/gift-card.ts`). Shared by the record editor's gift card payment and the gift card sale form.
/// The server decides `isOnline` from the same rule; the app only shows the result and submits the text as typed.
public enum GiftCardIdentity: Equatable, Sendable {
    /// Blank after trimming.
    case empty
    /// Exactly four digits: a physical card's serial number.
    case serialNumber(String)
    /// Anything else: the buyer's username of an online sale.
    case username(String)

    public init(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            self = .empty
        } else if GiftCardIdentity.isSerialNumber(trimmed) {
            self = .serialNumber(trimmed)
        } else {
            self = .username(trimmed)
        }
    }

    /// `/^\d{4}$/` on the trimmed text (ASCII digits only, like the JavaScript regex).
    public static func isSerialNumber(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.utf8.count == 4 && trimmed.utf8.allSatisfy { $0 >= 48 && $0 <= 57 }
    }

    /// Non-blank and not a serial number.
    public static func isUsername(_ text: String) -> Bool {
        if case .username = GiftCardIdentity(text) { return true }
        return false
    }
}

/// The `serialNumber` to send when creating a gift card sale (port of `giftCardSerialNumberForCreate` in
/// `apps/web/lib/gift-card.ts`): nil means "let the server assign the next number" (the suggested number was left as
/// is). Throws when the field is blank; the page shows `请填写礼物卡序列号或用户名`.
public func giftCardSerialNumberForCreate(_ serialNumber: String, wasEdited: Bool) throws(GiftCardIdentityError) -> String? {
    let trimmed = serialNumber.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { throw .missing }
    return GiftCardIdentity.isUsername(trimmed) || wasEdited ? trimmed : nil
}

public enum GiftCardIdentityError: Error, Equatable, Sendable {
    /// `请填写礼物卡序列号或用户名`
    case missing
}
