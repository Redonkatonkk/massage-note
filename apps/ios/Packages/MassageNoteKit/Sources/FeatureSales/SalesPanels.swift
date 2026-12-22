import MNCore
import MNModels
import MNSession
import MNSharedUI
import SwiftUI

// Entry points of FeatureSales (tech spec 9.7), shown at the bottom of the board. Signatures are fixed: FeatureBoard
// calls them; change them only together with every caller. Each panel owns its add and edit sheets and reads
// `StoreContext` and `ToastCenter` from the environment.

/// Gift card sales of the viewed day, from `board.giftCardSales`. After a successful write it calls `onChanged`
/// (the board re-reads; realtime also reports it). Hidden for employees on any day but the current one, read-only on
/// a closed day (the web board's rules).
public struct GiftCardSalesPanel: View {
    private let board: BoardResponse
    private let onChanged: @MainActor () async -> Void

    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts

    public init(board: BoardResponse, onChanged: @escaping @MainActor () async -> Void) {
        self.board = board
        self.onChanged = onChanged
    }

    public var body: some View {
        GiftCardSalesPanelView(
            board: board,
            model: GiftCardSalesModel(context: context, toasts: toasts, onChanged: onChanged),
        )
        .id(ObjectIdentifier(context))
    }
}

/// Lost customers (跑客) of `businessDate`; reads `lostCustomers(businessDate)` itself and refreshes on realtime
/// changes (`lostCustomersNeedRefresh`). Hidden for employees on any day but the current one, and when the server
/// answers 403 `LOST_CUSTOMER_HISTORY_FORBIDDEN`; read-only on a closed or future day.
public struct LostCustomersPanel: View {
    private let businessDate: BusinessDate
    private let isDayClosed: Bool

    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts

    public init(businessDate: BusinessDate, isDayClosed: Bool) {
        self.businessDate = businessDate
        self.isDayClosed = isDayClosed
    }

    public var body: some View {
        LostCustomersPanelView(
            model: LostCustomersModel(context: context, toasts: toasts, businessDate: businessDate, isDayClosed: isDayClosed),
            isDayClosed: isDayClosed,
        )
        .id(PanelKey(context: ObjectIdentifier(context), date: businessDate))
    }

    /// Another store or day is a new panel, so an old read cannot show on a new day (the web keys it the same way).
    private struct PanelKey: Hashable {
        var context: ObjectIdentifier
        var date: BusinessDate
    }
}
