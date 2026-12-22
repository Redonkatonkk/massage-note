import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI
import UIKit

/// The owner and manager layout (design doc 5.1, `shots/today.png`): the day's summary with the pending notice and
/// the closing entry, the unfinished quick records without a row, one panel per employee in dispatch order, the hidden
/// employees, and the 更多 menu's sheets.
struct ManagerBoardView: View {
    let model: BoardModel
    let board: BoardResponse
    let zoom: Namespace.ID

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            BoardSummaryPanel(model: model, board: board)
            if !model.savingWithoutRow.isEmpty {
                SavingWithoutRowPanel(model: model)
            }
            let rows = model.rowDisplays
            if rows.isEmpty {
                emptyBoard
            } else {
                ForEach(rows) { display in
                    EmployeeRowView(model: model, display: display, zoom: zoom)
                }
            }
            if !model.hiddenRows.isEmpty {
                HiddenRowsPanel(model: model)
            }
        }
    }

    /// The panel keeps its frame on an empty day and offers 添加员工 and 每周排工 (design doc 5.1 "空表").
    private var emptyBoard: some View {
        Panel {
            EmptyStateView(model.isCurrentBusinessDay ? tr("今天还没有员工上班") : tr("这个营业日没有记工")) {
                if !model.availableMembers.isEmpty {
                    AddMemberMenu(model: model, style: .button)
                }
                if model.canOpenWeeklyDispatch {
                    SecondaryButton(tr("每周排工")) { model.openWeeklyDispatch() }
                }
            }
        }
    }
}

/// 营业额 · 总收入 · 记工, then the notice row: how many records wait for payment, or that the day is closed, with
/// 日结 / 取消日结 on the right.
struct BoardSummaryPanel: View {
    let model: BoardModel
    let board: BoardResponse

    var body: some View {
        Panel(separated: true) {
            MetricStrip([
                Metric(tr("营业额"), value: Money.usd(board.statistics.revenueCents)),
                Metric(tr("总收入"), value: Money.usd(board.statistics.totalIncomeCents)),
                Metric(tr("记工"), value: "\(board.statistics.recordCount)", unit: tr("笔")),
            ])
            NoticeRow {
                notice
            } trailing: {
                if let title = model.closingEntryTitle, !model.isFutureBusinessDay {
                    TextButton(title, showsChevron: true) { model.openClosing() }
                }
            }
        }
    }

    @ViewBuilder private var notice: some View {
        if board.isClosed {
            DayNotice(
                tr("已日结"),
                tone: .positive,
                detail: model.canChangeRowVisibility ? tr("仅可隐藏或恢复员工") : tr("只读"),
            )
        } else if model.pendingCount > 0 {
            DayNotice(tr("%d 笔待结账", model.pendingCount), tone: .pending, detail: tr("结清后可日结"))
        } else {
            Text(model.isFutureBusinessDay ? tr("未来营业日") : tr("没有待结账的记工"))
                .foregroundStyle(MNColor.muted)
        }
    }
}

/// The state of the day in a notice row: a pill, then what it means for the viewer. Below each other at accessibility
/// text sizes, where half a row is narrower than a word.
struct DayNotice: View {
    private let status: String
    private let tone: StatusPill.Tone
    private let detail: String

    init(_ status: String, tone: StatusPill.Tone, detail: String) {
        self.status = status
        self.tone = tone
        self.detail = detail
    }

    var body: some View {
        AdaptiveStack(spacing: MNSpace.item) {
            StatusPill(status, tone: tone)
            Text(detail)
                .foregroundStyle(MNColor.muted)
        }
    }
}

/// Quick records still being written, or with an unknown result, whose employee's row is not on screen: name, start
/// time and state, with the chip's 重试. 日结 waits for them, so they sit right below its entry.
struct SavingWithoutRowPanel: View {
    let model: BoardModel

    var body: some View {
        Panel(separated: true) {
            ForEach(model.savingWithoutRow) { saving in
                ListRow {
                    Text(model.employeeName(of: saving))
                } subtitle: {
                    Text(StoreTime.display(saving.summary.start, timeZone: model.context.timeZone))
                        .money()
                    Text(saving.isUncertain ? tr("保存结果未确认") : tr("正在保存…"))
                        .foregroundStyle(saving.isUncertain ? MNColor.pendingText : MNColor.muted)
                } trailing: {
                    if saving.isUncertain {
                        SecondaryButton(tr("重试")) { model.retrySaving(saving.id) }
                            .requiresNetwork()
                    } else {
                        ProgressView()
                            .controlSize(.small)
                    }
                }
            }
        }
    }
}

/// 已隐藏员工 · N: each with its record count and 恢复显示 (today-board.tsx `hidden-rows-panel`).
struct HiddenRowsPanel: View {
    let model: BoardModel
    @Environment(\.realtimeStatus) private var realtimeStatus

    var body: some View {
        Panel("\(tr("已隐藏员工 ·")) \(model.hiddenRows.count)", separated: true) {
            ForEach(model.hiddenRows) { row in
                ListRow(row.membership.displayName, subtitle: tr("%d 条记工", serviceRecordCount(row.workRecords))) {
                    SecondaryButton(tr("恢复显示")) {
                        Task { await model.setHidden(row, false) }
                    }
                    .disabled(model.isWriting || realtimeStatus == .offline)
                }
            }
        }
    }
}

/// 添加员工: the active service providers not on the day's board yet.
struct AddMemberMenu: View {
    enum Style {
        /// A secondary button (the empty board).
        case button
        /// A menu item (the 更多 menu).
        case item
    }

    let model: BoardModel
    let style: Style

    var body: some View {
        Menu {
            ForEach(model.availableMembers) { member in
                Button(member.displayName) {
                    Task { await model.add(member) }
                }
            }
        } label: {
            switch style {
            case .button:
                Text(tr("添加员工"))
                    .frame(minHeight: MNSize.control)
                    .padding(.horizontal, MNSpace.panel)
            case .item:
                Label(tr("添加员工"), systemImage: "person.badge.plus")
            }
        }
        .modifier(AddMemberMenuStyle(style: style))
        .disabled(model.isWriting)
        .requiresNetwork()
    }
}

private struct AddMemberMenuStyle: ViewModifier {
    let style: AddMemberMenu.Style

    func body(content: Content) -> some View {
        switch style {
        case .button: content.buttonStyle(.mnSecondary)
        case .item: content
        }
    }
}

/// The 更多 menu of owners and managers (tech spec 9.4 "更多菜单"): 添加员工, 每周排工, the ranking actions and
/// 排序依据. Items that do not apply to the viewed day are left out.
struct BoardMoreMenu: View {
    let model: BoardModel
    @Environment(\.realtimeStatus) private var realtimeStatus

    var body: some View {
        Menu {
            if !model.availableMembers.isEmpty {
                AddMemberMenu(model: model, style: .item)
            }
            if model.canOpenWeeklyDispatch {
                Button(tr("每周排工"), systemImage: "calendar.badge.clock") { model.openWeeklyDispatch() }
            }
            if let rankTitle = model.rankTitle {
                Button(rankTitle, systemImage: "arrow.up.arrow.down") {
                    Task { await model.rank() }
                }
                .disabled(model.isWriting || realtimeStatus == .offline)
            }
            if model.rankingText != nil {
                Button(tr("复制排工顺序"), systemImage: "doc.on.doc") {
                    model.copyRanking { UIPasteboard.general.string = $0 }
                }
            }
            Button(tr("排序依据"), systemImage: "info.circle") { model.openRankingExplanation() }
        } label: {
            Image(systemName: "ellipsis.circle")
                .font(MNFont.panelTitle)
                .foregroundStyle(MNColor.text)
                .touchTarget()
        }
        .accessibilityLabel(Text(tr("更多操作")))
    }
}
