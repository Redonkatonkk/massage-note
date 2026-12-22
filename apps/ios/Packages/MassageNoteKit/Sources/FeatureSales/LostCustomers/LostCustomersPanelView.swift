import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The 跑客记录 panel (`shots/today-end.png`): one row per record (time, Walk-in, note, number of customers), 记录跑客 in
/// the header. Reads state and forwards actions only; `LostCustomersModel` reads and decides.
struct LostCustomersPanelView: View {
    let isDayClosed: Bool
    @State private var model: LostCustomersModel
    @Environment(\.realtimeStatus) private var realtimeStatus

    init(model: LostCustomersModel, isDayClosed: Bool) {
        _model = State(initialValue: model)
        self.isDayClosed = isDayClosed
    }

    var body: some View {
        Group {
            if model.isVisible {
                Panel(tr("跑客记录"), separated: true) {
                    LoadableView(
                        model.records,
                        sample: [LostCustomersPanelView.sampleRecord(model.businessDate)],
                        lastUpdated: model.loadedAt,
                        framed: false,
                        retry: { await model.reload() },
                    ) { records in
                        LostCustomerRows(
                            rows: records.map(LostCustomersModel.row),
                            canEdit: model.access.canEdit,
                        ) { record in
                            model.openEdit(record)
                        }
                    }
                } accessory: {
                    if model.access.canEdit {
                        TextButton(tr("记录跑客")) { model.openCreate() }
                            .disabled(!model.canAdd || realtimeStatus == .offline)
                    }
                }
                .sheet(item: $model.form) { form in
                    LostCustomerFormView(model: form)
                }
            }
        }
        .task { await model.appear() }
        .task { await model.observeChanges() }
        .onChange(of: isDayClosed) { _, isClosed in
            model.setDayClosed(isClosed)
        }
    }

    /// The shape of a row while the first read runs (drawn redacted).
    private static func sampleRecord(_ date: BusinessDate) -> LostCustomer {
        LostCustomer(id: "placeholder", storeId: "", businessDate: date, occurredTime: "12:00", customerCount: 1, version: 1)
    }
}

/// The rows, or a line saying there are none.
struct LostCustomerRows: View {
    let rows: [LostCustomerRow]
    let canEdit: Bool
    let open: (LostCustomer) -> Void

    var body: some View {
        if rows.isEmpty {
            Text(tr("这个营业日还没有跑客记录。"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, MNSpace.panel)
                .padding(.vertical, MNSpace.inset)
        } else {
            VStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    if index > 0 { Hairline() }
                    LostCustomerRowView(row: row, canEdit: canEdit) { open(row.record) }
                }
            }
        }
    }
}

/// One record: `3:15 PM`, `Walk-in` and the note below, `2 位` on the right.
struct LostCustomerRowView: View {
    let row: LostCustomerRow
    let canEdit: Bool
    let open: () -> Void

    var body: some View {
        if canEdit {
            Button(action: open) { content }
                .buttonStyle(.mnRow)
                .accessibilityHint(Text(tr("修改跑客记录")))
        } else {
            content
        }
    }

    private var content: some View {
        ListRow {
            Text(row.time).money()
        } subtitle: {
            if row.isWalkIn {
                Label {
                    Text(verbatim: "Walk-in")
                } icon: {
                    Image(systemName: "figure.walk")
                }
            }
            if let note = row.note {
                Text(note)
            }
        } trailing: {
            RowValue(row.count)
        }
    }
}
