@testable import FeatureRecordEditor
import MNCore
import MNModels
import Testing

/// Every case of `apps/web/lib/record-payment.test.ts` (记工保存时的付款判断), in order, plus the bridge from the App's
/// `Cents?` amount fields to the text the web compares.
struct RecordPaymentTests {
    private let emptyPayment = PaymentDraftText(status: .pendingPayment)

    private func payment(_ change: (inout PaymentDraftText) -> Void) -> PaymentDraftText {
        var payment = emptyPayment
        change(&payment)
        return payment
    }

    /// 付款完全空白时只保存记工详情
    @Test func `a blank payment saves only the record details`() {
        #expect(!shouldConfirmPaymentOnSave(emptyPayment))
    }

    /// 所有实收为零时保持待结账
    @Test func `all amounts zero keep the record pending`() {
        #expect(!shouldConfirmPaymentOnSave(payment { $0.cashService = "0" }))
    }

    /// 只要开始填写付款或小费，就会校验并确认付款
    @Test func `any payment or tip typed is validated and confirms the payment`() {
        #expect(shouldConfirmPaymentOnSave(payment { $0.cardTip = "10" }))
        #expect(!shouldConfirmPaymentOnSave(payment { $0.usesGiftCard = true }))
    }

    /// 已确认记录清零后也回到待结账
    @Test func `a confirmed record cleared to zero goes back to pending`() {
        #expect(!shouldConfirmPaymentOnSave(payment { $0.status = .confirmed }))
    }

    /// 四项零值格式与空白均待结账，礼物卡实收和非法输入仍进入校验
    @Test func `zero formats and blanks stay pending; gift card amounts and invalid text are validated`() {
        #expect(!shouldConfirmPaymentOnSave(payment {
            $0.status = .confirmed
            $0.cashService = "0.00"
            $0.cardService = " 0 "
            $0.cashTip = "0.0"
            $0.cardTip = ""
        }))
        #expect(shouldConfirmPaymentOnSave(payment {
            $0.usesGiftCard = true
            $0.giftCardService = "50"
        }))
        #expect(!shouldConfirmPaymentOnSave(payment { $0.giftCardService = "50" }))
        for cashService in ["-1", "wrong", "0.000", ".0"] {
            #expect(shouldConfirmPaymentOnSave(payment { $0.cashService = cashService }), "\(cashService)")
        }
    }

    /// 只标记已确认且实收服务费与应收不一致的记录
    @Test func `only confirmed records whose collected fee differs from the due amount are flagged`() {
        #expect(hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: 100))
        #expect(hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: -100))
        #expect(!hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: 0))
        #expect(!hasConfirmedPaymentMismatch(status: .pendingPayment, paymentDifferenceCents: 100))
        #expect(!hasConfirmedPaymentMismatch(status: .confirmed, paymentDifferenceCents: nil))
    }

    // MARK: The App's amount fields

    @Test func `amount fields turn into the web's input text, blank for nil`() {
        let record = EditorSamples.paidCombo
        let start = RecordFormStart(record: record, isNew: false, catalog: SampleDataCatalog.empty, timeZone: EditorSamples.timeZone)
        let text = PaymentDraftText(status: record.status, draft: start.draft)
        #expect(text.cardService == "110")
        #expect(text.cashService == "0")
        #expect(text.cardTip == "25")
        #expect(text.giftCardService == "0")
        #expect(!text.usesGiftCard)
        #expect(shouldConfirmPaymentOnSave(text))

        var draft = start.draft
        draft.cardService = 0
        draft.cardTip = nil
        draft.cashTip = 0
        #expect(!shouldConfirmPaymentOnSave(PaymentDraftText(status: .confirmed, draft: draft)))
        draft.cashTip = 1
        #expect(shouldConfirmPaymentOnSave(PaymentDraftText(status: .confirmed, draft: draft)))
    }

    @Test func `gift card amounts count only while the gift card is used`() {
        var draft = RecordFormStart(
            record: EditorSamples.pendingBody,
            isNew: false,
            catalog: SampleDataCatalog.empty,
            timeZone: EditorSamples.timeZone,
        ).draft
        draft.giftCardTip = 500
        #expect(!shouldConfirmPaymentOnSave(PaymentDraftText(status: .pendingPayment, draft: draft)))
        draft.usesGiftCard = true
        #expect(shouldConfirmPaymentOnSave(PaymentDraftText(status: .pendingPayment, draft: draft)))
    }
}

enum SampleDataCatalog {
    static let empty = CatalogResponse(serviceItems: [], addonItems: [], discountItems: [])
}
