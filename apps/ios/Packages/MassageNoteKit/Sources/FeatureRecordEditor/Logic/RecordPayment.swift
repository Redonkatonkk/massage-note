import Foundation
import MNCore
import MNModels

// Ported from apps/web/lib/record-payment.ts (tests: record-payment.test.ts → RecordPaymentTests.swift).

/// The payment fields of the record editor as typed (web `PaymentDraftState`). The App's amount fields hold
/// `Cents?`; `init(status:amounts:)` turns them back into the text the web compares, so both clients decide the
/// same way.
struct PaymentDraftText: Equatable {
    var status: WorkRecordStatus
    var cashService = ""
    var cardService = ""
    var usesGiftCard = false
    var giftCardSerialNumber = ""
    var giftCardService = ""
    var cashTip = ""
    var cardTip = ""
    var giftCardTip = ""
}

extension PaymentDraftText {
    /// The draft's amounts as their input text (`Money.inputText`: nil is blank).
    init(status: WorkRecordStatus, draft: RecordDraft) {
        self.init(
            status: status,
            cashService: Money.inputText(draft.cashService),
            cardService: Money.inputText(draft.cardService),
            usesGiftCard: draft.usesGiftCard,
            giftCardSerialNumber: draft.giftCardSerialNumber,
            giftCardService: Money.inputText(draft.giftCardService),
            cashTip: Money.inputText(draft.cashTip),
            cardTip: Money.inputText(draft.cardTip),
            giftCardTip: Money.inputText(draft.giftCardTip),
        )
    }
}

/// Whether saving confirms the payment (tech spec 9.6 `shouldConfirmPaymentOnSave`): any service or tip amount
/// that is not blank and not zero. Gift card amounts count only while the gift card is used. Invalid non-blank text
/// also counts, so it reaches validation instead of being ignored.
func shouldConfirmPaymentOnSave(_ payment: PaymentDraftText) -> Bool {
    var amounts = [payment.cashService, payment.cardService, payment.cashTip, payment.cardTip]
    if payment.usesGiftCard { amounts += [payment.giftCardService, payment.giftCardTip] }
    return amounts.contains { value in
        let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return false }
        // `/^\d+(?:\.\d{0,2})?$/` with ASCII digits, as in JavaScript.
        guard text.wholeMatch(of: /[0-9]+(?:\.[0-9]{0,2})?/) != nil else { return true }
        return text.contains { ("1" ... "9").contains($0) }
    }
}

/// A confirmed record whose collected service fee differs from the discounted fee (web
/// `hasConfirmedPaymentMismatch`).
func hasConfirmedPaymentMismatch(status: WorkRecordStatus, paymentDifferenceCents: Cents?) -> Bool {
    status == .confirmed && paymentDifferenceCents != nil && paymentDifferenceCents != 0
}
