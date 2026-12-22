import Dependencies
import Foundation
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import Observation

/// One sale as the panel lists it (`shots/today-end.png`: `#1042`, `2:40 PM  面值 $100`, `$100 刷卡`).
nonisolated struct GiftCardSaleRow: Identifiable, Equatable, Sendable {
    let sale: GiftCardSale
    /// `#1042` for a card, the username for an online sale.
    let title: String
    /// Time, `网上卖卡` for an online sale, face value, the actual discount when the sale had a rule, operator.
    let details: [String]
    /// What was received, whole dollars (board).
    let amount: String
    /// How: `刷卡`, `现金`, or both amounts.
    let method: String

    var id: String { sale.id }
}

/// The gift card sales panel at the bottom of the board (tech spec 9.7): the rows of `board.giftCardSales`, who may
/// add and change them, and the sale form it opens. It reads nothing itself; after a write the board re-reads.
///
/// Owners and managers see and change every sale and pick any active member as operator. Everyone else sees, opens
/// and records only their own sales, with themselves as the only operator: the server sends an employee the whole
/// store's sales of the current day, but the App shows an employee no other employee's name or amount (tech spec
/// 9.4, design doc 5.1).
@MainActor
@Observable
final class GiftCardSalesModel {
    /// The form on screen (a sheet); nil when closed.
    var form: GiftCardSaleFormModel?

    @ObservationIgnored private let context: StoreContext
    @ObservationIgnored private let toasts: ToastCenter
    @ObservationIgnored private let onChanged: @MainActor () async -> Void
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    /// `onChanged` re-reads the board (the panel's caller); it runs after every write that may have changed a sale.
    init(context: StoreContext, toasts: ToastCenter, onChanged: @escaping @MainActor () async -> Void) {
        self.context = context
        self.toasts = toasts
        self.onChanged = onChanged
    }

    func access(for board: BoardResponse) -> SalesAccess {
        SalesAccess.giftCardSales(
            canManage: context.canManage,
            viewDate: board.businessDate,
            today: context.currentDay.businessDate,
            isClosed: board.isClosed,
        )
    }

    /// The sales the viewer may see: every sale for owners and managers, only their own for everyone else.
    func sales(on board: BoardResponse) -> [GiftCardSale] {
        guard !context.canManage else { return board.giftCardSales }
        return board.giftCardSales.filter(isOwnSale)
    }

    func rows(for board: BoardResponse) -> [GiftCardSaleRow] {
        sales(on: board).map { Self.row($0, timeZone: context.timeZone) }
    }

    /// The line of an empty panel: the store's day for owners and managers, the employee's own sales otherwise
    /// (employees see the panel on the current day only).
    var emptyText: String {
        context.canManage ? tr("这个营业日还没有卖出礼物卡。") : tr("你今天还没有卖出礼物卡。")
    }

    /// 记录卖卡: a new sale of the board's day, the suggested number filled in, the current member as operator and the
    /// store's discount rule.
    func openCreate(board: BoardResponse) {
        guard access(for: board).canEdit else { return }
        let operators = operatorChoices(keeping: nil)
        form = makeForm(
            mode: .create(businessDate: board.businessDate, suggestedSerialNumber: board.nextGiftCardSerialNumber),
            operators: operators,
            operatorID: Self.defaultOperatorID(operators: operators, currentMembershipID: context.membershipID),
            rule: GiftCardDiscountRule(settings: context.details),
        )
    }

    /// A row: the sale with its saved rule and operator. Employees open only their own sales.
    func openEdit(_ sale: GiftCardSale, board: BoardResponse) {
        guard access(for: board).canEdit, context.canManage || isOwnSale(sale) else { return }
        form = makeForm(
            mode: .edit(sale),
            operators: operatorChoices(keeping: sale),
            operatorID: sale.operatorMembershipId,
            rule: GiftCardDiscountRule(snapshotOf: sale),
        )
    }

    private func isOwnSale(_ sale: GiftCardSale) -> Bool {
        sale.operatorMembershipId == context.membershipID
    }

    /// The 操作人 menu: the active members for owners and managers; for everyone else only themselves, built from
    /// their own membership, so it does not depend on the board's rows (an employee who has not clocked in has none).
    private func operatorChoices(keeping sale: GiftCardSale?) -> [GiftCardOperator] {
        guard context.canManage else {
            return [GiftCardOperator(id: context.membershipID, name: context.displayName)]
        }
        return Self.operators(members: context.members, keeping: sale)
    }

    private func makeForm(
        mode: GiftCardSaleFormModel.Mode,
        operators: [GiftCardOperator],
        operatorID: String,
        rule: GiftCardDiscountRule,
    ) -> GiftCardSaleFormModel {
        withDependencies(from: self) {
            GiftCardSaleFormModel(
                storeID: context.storeID,
                mode: mode,
                operators: operators,
                operatorID: operatorID,
                rule: rule,
                ownOperatorOnly: !context.canManage,
                key: IdempotencyKey(uuid: uuid()),
                toasts: toasts,
                onSaved: { [weak self] in await self?.formSaved() },
                onStale: { [weak self] in await self?.onChanged() },
                onClose: { [weak self] in self?.form = nil },
            )
        }
    }

    private func formSaved() async {
        form = nil
        await onChanged()
    }

    // MARK: Rules

    /// Active members, in the store's order (the web's `activeMembers`). An edited sale's operator who is no longer
    /// active is kept as a choice, so the picker shows who sold it.
    static func operators(members: [StoreMember], keeping sale: GiftCardSale?) -> [GiftCardOperator] {
        var operators = members
            .filter { $0.status == "ACTIVE" && $0.deletedAt == nil }
            .map { GiftCardOperator(id: $0.id, name: $0.displayName) }
        if let sale, !operators.contains(where: { $0.id == sale.operatorMembershipId }) {
            operators.append(GiftCardOperator(id: sale.operatorMembershipId, name: sale.operator.displayName))
        }
        return operators
    }

    /// The current member when active, else the first active member, else none (`请选择员工`).
    static func defaultOperatorID(operators: [GiftCardOperator], currentMembershipID: String) -> String {
        if operators.contains(where: { $0.id == currentMembershipID }) { return currentMembershipID }
        return operators.first?.id ?? ""
    }

    static func row(_ sale: GiftCardSale, timeZone: TimeZone) -> GiftCardSaleRow {
        let isOnline = sale.isOnline ?? GiftCardIdentity.isUsername(sale.serialNumber)
        var details = [StoreTime.display(sale.createdAt, timeZone: timeZone)]
        if isOnline { details.append(tr("网上卖卡")) }
        details.append(tr("面值 %@", Money.usd(sale.faceValueCents)))
        if sale.discountRateBps > 0 {
            details.append(GiftCardActualDiscount(faceValueCents: sale.faceValueCents, receivedCents: sale.amountCents).text())
        }
        details.append(tr("操作人 · %@", sale.operator.displayName))
        let method = switch (sale.cashCents > 0, sale.cardCents > 0) {
        case (true, true): tr("现金 %@ · 刷卡 %@", Money.usd(sale.cashCents), Money.usd(sale.cardCents))
        case (true, false): tr("现金")
        case (false, true): tr("刷卡")
        case (false, false): ""
        }
        return GiftCardSaleRow(
            sale: sale,
            title: isOnline ? sale.serialNumber : "#" + sale.serialNumber,
            details: details,
            amount: Money.usd(sale.amountCents),
            method: method,
        )
    }
}
