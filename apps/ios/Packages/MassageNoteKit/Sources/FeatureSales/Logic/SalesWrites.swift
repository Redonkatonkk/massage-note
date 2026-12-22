import Foundation
import MNCore
import MNModels
import MNStrings

/// One gift card sale write with the body the server receives (tech spec 9.7).
nonisolated enum GiftCardSaleWrite: Equatable, Sendable {
    /// `POST …/gift-card-sales`.
    case create(CreateGiftCardSaleInput)
    /// `PATCH …/gift-card-sales/:saleId`.
    case update(saleID: String, UpdateGiftCardSaleInput)
    /// `DELETE …/gift-card-sales/:saleId`.
    case delete(saleID: String, DeleteGiftCardSaleInput)
}

/// One lost customer write with the body the server receives (tech spec 9.7).
nonisolated enum LostCustomerWrite: Equatable, Sendable {
    /// `POST …/lost-customers`.
    case create(CreateLostCustomerInput)
    /// `PATCH …/lost-customers/:id`.
    case update(id: String, UpdateLostCustomerInput)
    /// `DELETE …/lost-customers/:id`.
    case delete(id: String, DeleteLostCustomerInput)

    /// The success toast (the web's notices).
    var successMessage: String {
        switch self {
        case .create, .update: tr("跑客记录已保存")
        case .delete: tr("跑客记录已删除")
        }
    }
}

/// A write whose result is unknown (tech spec 7.6): 重试 sends the same body with the same key, so the server runs it
/// at most once.
nonisolated struct PendingWrite<Write: Equatable & Sendable>: Equatable, Sendable {
    let write: Write
    let key: IdempotencyKey
}

nonisolated extension String {
    /// Without surrounding whitespace and line breaks.
    var trimmed: String {
        trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
