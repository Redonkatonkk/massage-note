import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The employee layout (design doc 5.1, `shots/today-emp.png`): the viewer's own status and totals, 记一笔 (上班 before
/// they are on the day's board, 已日结 on a closed day), then their records as full-width cards, newest first. It reads
/// only `EmployeeBoardDisplay`, which holds nothing of other employees (tech spec 9.4).
struct EmployeeBoardView: View {
    let model: BoardModel
    let display: EmployeeBoardDisplay
    let zoom: Namespace.ID
    @Environment(\.realtimeStatus) private var realtimeStatus

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            if let row = display.row {
                ownPanel(row)
            }
            primaryAction
            if display.showsRecords {
                records
            } else if let emptyText = display.emptyText {
                Panel {
                    EmptyStateView(emptyText)
                }
            }
        }
    }

    /// Status dot, name and status, then 大费 · 小费 · 总收入 of the viewer's row.
    private func ownPanel(_ row: BoardRow) -> some View {
        Panel(separated: true) {
            HStack(spacing: MNSpace.item) {
                if let status = display.status {
                    StatusDot(StatusDot.Status(status.dot))
                        .accessibilityHidden(true)
                }
                Text(row.membership.displayName)
                    .font(MNFont.panelTitle)
                    .foregroundStyle(MNColor.text)
                if let status = display.status {
                    Text(status.text)
                        .font(MNFont.label)
                        .foregroundStyle(status.kind == .working ? MNColor.busy : MNColor.muted)
                        .money()
                    if let issues = status.issues {
                        Text(issues)
                            .font(MNFont.label.weight(.semibold))
                            .foregroundStyle(MNColor.negative)
                    }
                }
            }
            .padding(.horizontal, MNSpace.panel)
            .frame(maxWidth: .infinity, minHeight: MNSize.touch, alignment: .leading)
            .accessibilityElement(children: .combine)
            MetricStrip([
                Metric(tr("大费"), value: Money.usd(row.statistics.grossFeeBaseCents)),
                Metric(tr("小费"), value: Money.usd(row.statistics.totalTipCents)),
                Metric(tr("总收入"), value: Money.usd(row.statistics.employeeIncomeCents)),
            ])
        }
    }

    /// 记一笔 for themselves, or 上班 (`canShowEmployeeClockIn`). A closed day has neither: 已日结 says why, for every
    /// role as on the web.
    @ViewBuilder private var primaryAction: some View {
        if display.canClockIn {
            PrimaryButton(model.isWriting ? tr("正在上班…") : tr("上班")) {
                Task { await model.clockIn() }
            }
            .disabled(model.isWriting || realtimeStatus == .offline)
        } else if display.canAdd, let row = display.row {
            PrimaryButton(tr("记一笔")) { model.openQuickRecord(for: row) }
                .disabled(realtimeStatus == .offline)
        } else if display.isDayClosed {
            Panel {
                NoticeRow {
                    DayNotice(tr("已日结"), tone: .positive, detail: tr("只读"))
                }
            }
        }
    }

    /// 我的记工 · N 笔, with saving and saved records ordered newest first. A waiting card shows 待结账
    /// and 结账 itself, so the section has no separate pending count (mockup `today-emp.html`).
    private var records: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            HStack {
                Text(tr("我的记工"))
                    .font(MNFont.panelTitle)
                    .foregroundStyle(MNColor.text)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Text(tr("%d 笔", display.records.count { $0.status != .placeholder }))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
            .padding(.top, MNSpace.tight)
            ForEach(boardRecordItems(display.records, saving: display.saving, arrival: model.quickRecordArrival)) { item in
                recordItem(item)
                    .modifier(QuickRecordCardEntrance(itemID: item.id, arrival: model.quickRecordArrival))
            }
            if display.records.isEmpty, display.saving.isEmpty {
                Panel {
                    EmptyStateView(tr("还没有记工"))
                }
            }
        }
    }

    @ViewBuilder private func recordItem(_ item: TrackItem) -> some View {
        switch item {
        case let .record(record, _):
            RecordCard(
                RecordSummary(record),
                timeZone: model.context.timeZone,
                onOpen: { model.openRecord(record) },
                onCheckout: { model.openRecord(record, focus: .cardServiceFee) },
            )
            .disabled(!display.recordsEnabled)
            .recordZoomSource(id: "record-\(record.id)", in: zoom)
        case let .saving(saving):
            SavingCard(saving: saving, timeZone: model.context.timeZone) {
                model.retrySaving(saving.id)
            }
        case .add:
            EmptyView()
        }
    }
}

/// A quick record of the employee still being written, as a full-width card.
struct SavingCard: View {
    let saving: SavingRecord
    let timeZone: TimeZone
    let retry: () -> Void

    var body: some View {
        Panel {
            HStack(spacing: MNSpace.item) {
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    Text(saving.summary.serviceName.isEmpty ? tr("占位") : saving.summary.serviceName)
                        .font(MNFont.bodyStrong)
                        .foregroundStyle(MNColor.text)
                    Text(StoreTime.display(saving.summary.start, timeZone: timeZone))
                        .font(MNFont.chip)
                        .foregroundStyle(MNColor.muted)
                        .money()
                }
                Spacer()
                if saving.isUncertain {
                    Text(tr("保存结果未确认"))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.pendingText)
                    TextButton(tr("重试"), action: retry)
                        .requiresNetwork()
                } else {
                    ProgressView()
                        .controlSize(.small)
                    Text(tr("正在保存…"))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                }
            }
            .padding(.horizontal, MNSpace.panel)
            .padding(.vertical, MNSpace.inset)
        }
        .accessibilityElement(children: .combine)
    }
}
