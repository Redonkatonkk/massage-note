import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The 礼物卡销售 panel (`shots/today-end.png`): one row per sale, 记录卖卡 in the header. Rows open the edit form while
/// the day takes writes. Reads state and forwards actions only; `GiftCardSalesModel` decides.
struct GiftCardSalesPanelView: View {
    let board: BoardResponse
    @State private var model: GiftCardSalesModel
    @Environment(\.realtimeStatus) private var realtimeStatus

    init(board: BoardResponse, model: GiftCardSalesModel) {
        self.board = board
        _model = State(initialValue: model)
    }

    var body: some View {
        let access = model.access(for: board)
        if access.isVisible {
            Panel(tr("礼物卡销售"), separated: true) {
                let rows = model.rows(for: board)
                if rows.isEmpty {
                    Text(model.emptyText)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, MNSpace.panel)
                        .padding(.vertical, MNSpace.inset)
                } else {
                    ForEach(rows) { row in
                        GiftCardSaleRowView(row: row, canEdit: access.canEdit) {
                            model.openEdit(row.sale, board: board)
                        }
                    }
                }
            } accessory: {
                if access.canEdit {
                    TextButton(tr("记录卖卡")) { model.openCreate(board: board) }
                        .disabled(realtimeStatus == .offline)
                }
            }
            .sheet(item: $model.form) { form in
                GiftCardSaleFormView(model: form)
            }
        }
    }
}

/// One sale: `#1042` (or the username), time, face value, discount and operator below, the amount received and how on
/// the right.
struct GiftCardSaleRowView: View {
    let row: GiftCardSaleRow
    let canEdit: Bool
    let open: () -> Void

    var body: some View {
        if canEdit {
            Button(action: open) { content }
                .buttonStyle(.mnRow)
                .accessibilityHint(Text(tr("修改卖卡记录")))
        } else {
            content
        }
    }

    private var content: some View {
        ListRow {
            Text(row.title)
                .money()
                .lineLimit(2)
        } subtitle: {
            ForEach(Array(row.details.enumerated()), id: \.offset) { _, detail in
                Text(detail).money()
            }
        } trailing: {
            RowValue(row.amount, caption: row.method.isEmpty ? nil : row.method)
        }
    }
}
