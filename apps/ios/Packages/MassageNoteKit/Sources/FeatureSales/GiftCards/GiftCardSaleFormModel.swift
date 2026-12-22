import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// One choice of the 操作人 picker.
nonisolated struct GiftCardOperator: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
}

/// The sale form (`记录卖出的礼物卡` / `修改卖卡记录`, tech spec 9.7; web `gift-card-sales.tsx`): the identity field
/// with its live recognition, face value, cash, card, operator, the payable preview, and the writes with their error
/// paths (tech spec 7.6). One `IdempotencyKey` per opening; a refused write gets a new one, an unknown result is
/// retried with the same one.
@MainActor
@Observable
final class GiftCardSaleFormModel: Identifiable {
    /// Which sale the form writes.
    enum Mode: Equatable {
        /// A new sale on `businessDate`; the identity field starts with `suggestedSerialNumber` when it is a
        /// four-digit number (`board.nextGiftCardSerialNumber`; empty once 9999 is used up).
        case create(businessDate: BusinessDate, suggestedSerialNumber: String)
        /// The sale as last read; changes and the deletion send its `version`.
        case edit(GiftCardSale)
    }

    /// The fields a validation message sits under.
    enum Field: Hashable {
        case identity
        case faceValue
        case payment
        case operatorID
    }

    /// What the user typed and chose, for `hasChanges`. The reason of a deletion is not part of it: leaving then means
    /// not deleting.
    private struct Entries: Equatable {
        var identity = ""
        var faceValue: Cents?
        var cash: Cents?
        var card: Cents?
        var operatorID = ""
    }

    /// The identity field's longest text (web `maxLength={120}`, contract `max(120)`).
    static let identityLimit = 120
    /// The deletion reason's longest text (contract `max(500)`).
    static let reasonLimit = 500

    private(set) var mode: Mode
    private(set) var operators: [GiftCardOperator]
    /// The discount rule of the preview: the store's settings for a new sale, the saved snapshot for an edit.
    private(set) var rule: GiftCardDiscountRule
    private(set) var identity: String
    /// The suggested number was changed (`serialNumberWasEdited`): it is then sent as typed.
    private(set) var identityWasEdited = false
    var faceValue: Cents?
    var cash: Cents?
    var card: Cents?
    var operatorID: String
    private(set) var deleteReason = ""
    /// Set by the first 保存; from then on `errors` follows what is typed.
    private(set) var showsErrors = false
    private(set) var isWriting = false
    /// The last write's result is unknown; the form offers 重试 with the same body and key.
    private(set) var uncertainWrite: PendingWrite<GiftCardSaleWrite>?
    /// The server's copy from a 409, shown for the user to check; never merged or resent on its own.
    private(set) var latestCopy: GiftCardSale?
    /// `实际收款与折后应付金额不一致，是否按实际收款保存？` is on screen.
    var isConfirmingMismatch = false
    /// The in-place second step of 删除记录 (design doc 4.6) is open.
    var isConfirmingDelete = false
    /// 取消 was tapped with unsaved changes: the view asks whether to discard them.
    var isConfirmingDiscard = false
    /// 取消 was tapped while `uncertainWrite` is set: the view asks whether to leave without retrying it.
    var isConfirmingUnconfirmedClose = false

    /// The fields as the form opened, or as `adoptLatest()` filled them.
    @ObservationIgnored private var openingEntries = Entries()
    @ObservationIgnored private let storeID: String
    /// An employee's form: `operators` holds only the viewer, and a server copy sold by anyone else is never shown.
    @ObservationIgnored private let ownOperatorOnly: Bool
    @ObservationIgnored private let toasts: ToastCenter
    @ObservationIgnored private let onSaved: @MainActor () async -> Void
    @ObservationIgnored private let onStale: @MainActor () async -> Void
    @ObservationIgnored private let onClose: @MainActor () -> Void
    @ObservationIgnored private var key: IdempotencyKey
    @ObservationIgnored @Dependency(\.salesClient) private var salesClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    /// `onSaved` closes the form and re-reads the board; `onStale` re-reads the board and keeps the form (an unknown
    /// result, a 409); `onClose` closes the form. `ownOperatorOnly` is set for employees (tech spec 9.4): `operators`
    /// is then only themselves.
    init(
        storeID: String,
        mode: Mode,
        operators: [GiftCardOperator],
        operatorID: String,
        rule: GiftCardDiscountRule,
        ownOperatorOnly: Bool = false,
        key: IdempotencyKey,
        toasts: ToastCenter,
        onSaved: @escaping @MainActor () async -> Void,
        onStale: @escaping @MainActor () async -> Void,
        onClose: @escaping @MainActor () -> Void,
    ) {
        self.storeID = storeID
        self.mode = mode
        self.operators = operators
        self.operatorID = operatorID
        self.rule = rule
        self.ownOperatorOnly = ownOperatorOnly
        self.key = key
        self.toasts = toasts
        self.onSaved = onSaved
        self.onStale = onStale
        self.onClose = onClose
        switch mode {
        case let .create(_, suggested):
            identity = GiftCardIdentity.isSerialNumber(suggested) ? suggested : ""
        case let .edit(sale):
            identity = sale.serialNumber
            faceValue = sale.faceValueCents
            cash = sale.cashCents
            card = sale.cardCents
        }
        openingEntries = entries
    }

    // MARK: State for the view

    var isEditing: Bool {
        if case .edit = mode { return true }
        return false
    }

    /// The sale being changed.
    var sale: GiftCardSale? {
        if case let .edit(sale) = mode { return sale }
        return nil
    }

    /// Fields and buttons wait while a write runs or an unknown result waits for 重试.
    var isLocked: Bool {
        isWriting || uncertainWrite != nil
    }

    private var entries: Entries {
        Entries(identity: identity, faceValue: faceValue, cash: cash, card: card, operatorID: operatorID)
    }

    /// The fields differ from what the form opened with (or took over with `adoptLatest()`).
    var hasChanges: Bool {
        entries != openingEntries
    }

    /// Swiping the sheet down would skip a question of `requestClose()` or leave a write running.
    var blocksInteractiveDismiss: Bool {
        hasChanges || isLocked
    }

    var title: String {
        isEditing ? tr("修改卖卡记录") : tr("记录卖出的礼物卡")
    }

    /// What the identity field holds right now: a serial number, a username, or nothing.
    var recognition: GiftCardIdentity {
        GiftCardIdentity(identity)
    }

    /// The note under the identity field of a new sale (the web's two texts).
    var suggestionNote: String? {
        guard case let .create(_, suggested) = mode else { return nil }
        return GiftCardIdentity.isSerialNumber(suggested)
            ? tr("默认使用系统建议号码，也可填写其他四位序列号或用户名。多人同时使用默认号码时，以保存后的号码为准。")
            : tr("自动号码已用完，可填写未使用的四位序列号或用户名。")
    }

    var discountCents: Cents {
        rule.discountCents(faceValueCents: faceValue)
    }

    /// 折后应付金额; nil until a face value is typed.
    var payableCents: Cents? {
        rule.payableCents(faceValueCents: faceValue)
    }

    /// 现金＋刷卡; nil when the sum is out of range.
    var paymentTotalCents: Cents? {
        giftCardPaymentTotal(cashCents: cash, cardCents: card)
    }

    /// `5.00% · -$5.00`, or `本单无折扣`.
    var discountText: String {
        discountCents > 0
            ? tr("%@%% · -%@", rule.rateText, Money.usdPrecise(discountCents))
            : tr("本单无折扣")
    }

    /// `面值满 $100.00 时应用 5.00%` while a rule exists that this face value does not reach.
    var discountHint: String? {
        guard rule.rateBps > 0, discountCents == 0 else { return nil }
        return tr("面值满 %@ 时应用 %@%%", Money.usdPrecise(rule.thresholdCents), rule.rateText)
    }

    /// 实际折扣 from what is received, once a face value and a payment are typed.
    var actualDiscount: GiftCardActualDiscount? {
        guard let face = faceValue, face > 0, let total = paymentTotalCents, total > 0 else { return nil }
        return GiftCardActualDiscount(faceValueCents: face, receivedCents: total)
    }

    /// Cash plus card is not the payable amount: 保存 asks first.
    var paymentDiffers: Bool {
        guard let payable = payableCents, let total = paymentTotalCents else { return false }
        return total != payable
    }

    /// The messages under the fields, after the first 保存.
    var errors: [Field: String] {
        showsErrors ? validated().errors : [:]
    }

    // MARK: Editing

    /// Typing in the identity field. Changing the suggested number of a new sale makes it a custom number.
    func setIdentity(_ text: String) {
        let limited = text.limited(toUTF16: Self.identityLimit)
        guard limited != identity else { return }
        identity = limited
        if case .create = mode { identityWasEdited = true }
    }

    func setDeleteReason(_ text: String) {
        deleteReason = text.limited(toUTF16: Self.reasonLimit)
    }

    /// Takes the server's latest copy into the form (the user's choice after a 409): the next 保存 or 删除 starts from
    /// it with a new key.
    func adoptLatest() {
        guard let latest = latestCopy, !isWriting else { return }
        mode = .edit(latest)
        rule = GiftCardDiscountRule(snapshotOf: latest)
        identity = latest.serialNumber
        faceValue = latest.faceValueCents
        cash = latest.cashCents
        card = latest.cardCents
        operatorID = latest.operatorMembershipId
        if !operators.contains(where: { $0.id == latest.operatorMembershipId }) {
            operators.append(GiftCardOperator(id: latest.operator.id, name: latest.operator.displayName))
        }
        latestCopy = nil
        uncertainWrite = nil
        showsErrors = false
        isConfirmingDelete = false
        deleteReason = ""
        openingEntries = entries
        key = IdempotencyKey(uuid: uuid())
    }

    // MARK: Leaving

    /// 取消: closes at once when nothing was typed, asks first otherwise. With a write whose result is unknown it asks
    /// `结果未确认，仍要关闭？`: only this form can send that write again with its key. A sale entered anew has a new key,
    /// and with the suggested number left alone the server would record it as a second sale.
    func requestClose() {
        if uncertainWrite != nil {
            isConfirmingUnconfirmedClose = true
        } else if hasChanges {
            isConfirmingDiscard = true
        } else {
            onClose()
        }
    }

    /// 放弃修改 or 仍要关闭. A write whose result is unknown may have run, so the board is then read once more.
    func close() async {
        isConfirmingDiscard = false
        isConfirmingUnconfirmedClose = false
        onClose()
        if uncertainWrite != nil { await onStale() }
    }

    // MARK: Writes

    /// 保存卖卡记录: checks the fields, asks when cash plus card is not the payable amount, then sends.
    func save() async {
        guard !isLocked else { return }
        showsErrors = true
        guard let write = validated().write else { return }
        if paymentDiffers {
            isConfirmingMismatch = true
            return
        }
        await perform(write, key: key)
    }

    /// The mismatch question was answered with 保存: the payment is saved as received.
    func confirmMismatch() async {
        isConfirmingMismatch = false
        guard !isLocked, let write = validated().write else { return }
        await perform(write, key: key)
    }

    /// 删除记录, first step: shows the warning, the optional reason and 确认删除.
    func beginDelete() {
        guard isEditing, !isLocked else { return }
        isConfirmingDelete = true
    }

    func cancelDelete() {
        isConfirmingDelete = false
    }

    /// 确认删除: deletes with the sale's version and the trimmed reason, if any.
    func confirmDelete() async {
        guard case let .edit(sale) = mode, !isLocked else { return }
        let reason = deleteReason.trimmed
        let input = DeleteGiftCardSaleInput(version: sale.version, reason: reason.isEmpty ? nil : reason)
        await perform(.delete(saleID: sale.id, input), key: key)
    }

    /// 重试 after an unknown result: the same body and key.
    func retry() async {
        guard let pending = uncertainWrite, !isWriting else { return }
        uncertainWrite = nil
        await perform(pending.write, key: pending.key)
    }

    private func perform(_ write: GiftCardSaleWrite, key: IdempotencyKey) async {
        isWriting = true
        let outcome = await WriteOutcome.perform { try await send(write, key: key) }
        isWriting = false
        switch outcome {
        case let .succeeded(created):
            toasts.show(Self.successMessage(of: write, created: created), style: .success)
            await onSaved()
        case .uncertain:
            uncertainWrite = PendingWrite(write: write, key: key)
            // If it did run, the board shows the sale while 重试 waits.
            await onStale()
        case let .failed(error):
            self.key = IdempotencyKey(uuid: uuid())
            toasts.show(error)
            guard error.kind == .conflict else { return }
            if let latest = Self.latest(from: error, saleID: sale?.id), mayShow(latest) {
                latestCopy = latest
                isConfirmingDelete = false
            }
            await onStale()
        }
    }

    private func send(_ write: GiftCardSaleWrite, key: IdempotencyKey) async throws -> GiftCardSale? {
        switch write {
        case let .create(input):
            return try await salesClient.createGiftCardSale(storeID, input, key)
        case let .update(saleID, input):
            try await salesClient.updateGiftCardSale(storeID, saleID, input, key)
            return nil
        case let .delete(saleID, input):
            try await salesClient.deleteGiftCardSale(storeID, saleID, input, key)
            return nil
        }
    }

    /// The body to send, or the messages that stop it (the web's checks in `save()`).
    private func validated() -> (write: GiftCardSaleWrite?, errors: [Field: String]) {
        var errors: [Field: String] = [:]
        var serialNumber: String?
        switch mode {
        case .create:
            do {
                serialNumber = try giftCardSerialNumberForCreate(identity, wasEdited: identityWasEdited)
            } catch {
                errors[.identity] = tr("请填写礼物卡序列号或用户名")
            }
        case .edit:
            serialNumber = identity.trimmed
            if identity.trimmed.isEmpty { errors[.identity] = tr("请填写礼物卡序列号或用户名") }
        }
        if operatorID.isEmpty { errors[.operatorID] = tr("请选择操作人") }
        if let face = faceValue {
            if face <= 0 { errors[.faceValue] = tr("礼物卡总金额必须大于 0") }
        } else {
            errors[.faceValue] = tr("请先输入礼物卡总金额")
        }
        if let total = paymentTotalCents {
            if total <= 0 { errors[.payment] = tr("礼物卡付款总额必须大于 0") }
        } else {
            errors[.payment] = tr("金额超出系统允许范围")
        }
        guard errors.isEmpty, let face = faceValue else { return (nil, errors) }
        switch mode {
        case let .create(businessDate, _):
            let input = CreateGiftCardSaleInput(
                businessDate: businessDate,
                serialNumber: serialNumber,
                faceValueCents: face,
                cashCents: cash ?? 0,
                cardCents: card ?? 0,
                operatorMembershipId: operatorID,
            )
            return (.create(input), errors)
        case let .edit(sale):
            let input = UpdateGiftCardSaleInput(
                version: sale.version,
                serialNumber: serialNumber,
                faceValueCents: face,
                cashCents: cash ?? 0,
                cardCents: card ?? 0,
                operatorMembershipId: operatorID,
            )
            return (.update(saleID: sale.id, input), errors)
        }
    }

    /// The web's notices.
    private static func successMessage(of write: GiftCardSaleWrite, created: GiftCardSale?) -> String {
        switch write {
        case .create:
            guard let created else { return tr("礼物卡销售已记录，金额全部计入店铺收入") }
            return created.isOnline == true
                ? tr("网上卖卡 · 用户名 %@ 已记录，金额全部计入店铺收入", created.serialNumber)
                : tr("礼物卡 %@ 已记录，金额全部计入店铺收入", created.serialNumber)
        case .update:
            return tr("礼物卡销售记录已更新")
        case .delete:
            return tr("礼物卡销售记录已删除")
        }
    }

    /// An employee is not shown a copy whose operator is now someone else (an owner or manager changed it): it would
    /// name a coworker. The 409 then only reports, as one without a copy does, and the board re-reads.
    private func mayShow(_ latest: GiftCardSale) -> Bool {
        !ownOperatorOnly || operators.contains { $0.id == latest.operatorMembershipId }
    }

    /// The sale in a 409's `latestResource` (`GIFT_CARD_SALE_VERSION_CONFLICT` sends it), when it is this one.
    private static func latest(from error: AppError, saleID: String?) -> GiftCardSale? {
        guard let saleID,
              let data = error.latestResourceData,
              let latest = try? MNJSON.decoder.decode(GiftCardSale.self, from: data),
              latest.id == saleID
        else { return nil }
        return latest
    }
}
