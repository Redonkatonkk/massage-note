import FeatureRecordEditor
import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// One employee on the owner board (mockup `.emp-h` + `.track` + `.emp-f`): status dot, name and status, the
/// record count that opens the row actions; the chip track scrolled to its end so 记一笔 and the latest record show;
/// then 大费, 小费 and 总收入 of the row.
struct EmployeeRowView: View {
    let model: BoardModel
    let display: BoardRowDisplay
    let zoom: Namespace.ID

    var body: some View {
        Panel {
            header
            RecordTrack(model: model, display: display, zoom: zoom)
            if display.showsTotals {
                RowTotals(statistics: display.row.statistics)
            }
        }
    }

    private var header: some View {
        AdaptiveStack(spacing: MNSpace.item) {
            HStack(spacing: MNSpace.item) {
                StatusDot(StatusDot.Status(display.status.dot))
                    .accessibilityHidden(true)
                Text(display.row.membership.displayName)
                    .font(MNFont.panelTitle)
                    .foregroundStyle(MNColor.text)
                Text(display.status.text)
                    .font(MNFont.label)
                    .foregroundStyle(display.status.kind == .working ? MNColor.busy : MNColor.muted)
                    .money()
                if let issues = display.status.issues {
                    Text(issues)
                        .font(MNFont.label.weight(.semibold))
                        .foregroundStyle(MNColor.negative)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            RowActionsMenu(model: model, display: display)
        }
        .padding(.horizontal, MNSpace.panel)
        .frame(minHeight: MNSize.touch)
    }
}

/// The row badge `4 笔 ⌄`: 隐藏, 上移, 下移 and 个人日结 (tech spec 9.4 "员工行操作"). A row without any of them, such as
/// a former member's on a closed today, shows the count alone.
struct RowActionsMenu: View {
    let model: BoardModel
    let display: BoardRowDisplay
    @Environment(\.realtimeStatus) private var realtimeStatus

    var body: some View {
        if model.canChangeRowVisibility || display.opensStatement {
            menu
        } else {
            count
                .foregroundStyle(MNColor.muted)
        }
    }

    private var count: some View {
        Text(tr("%d 笔", display.count))
            .font(MNFont.label)
            .money()
    }

    private var menu: some View {
        let isBlocked = model.isWriting || realtimeStatus == .offline
        return Menu {
            if model.canChangeRowVisibility {
                Button(tr("隐藏"), systemImage: "eye.slash") {
                    Task { await model.setHidden(display.row, true) }
                }
                .disabled(isBlocked)
            }
            if display.canMoveUp {
                Button(tr("上移"), systemImage: "arrow.up") {
                    Task { await model.move(display.row, by: -1) }
                }
                .disabled(isBlocked)
            }
            if display.canMoveDown {
                Button(tr("下移"), systemImage: "arrow.down") {
                    Task { await model.move(display.row, by: 1) }
                }
                .disabled(isBlocked)
            }
            if display.opensStatement {
                Button(tr("个人日结"), systemImage: "doc.text") { model.openStatement(display.row) }
            }
        } label: {
            HStack(spacing: MNSpace.tight) {
                count
                Chevron(.down)
            }
            .foregroundStyle(MNColor.muted)
            .touchTarget()
        }
        .accessibilityLabel(Text(tr("%d 笔", display.count)))
        .accessibilityHint(Text(tr("%@ 的操作", display.row.membership.displayName)))
    }
}

/// Dispatch cards and 记一笔 form the leading group. Excluded cards dock to the far edge of a short track.
struct RecordTrack: View {
    let model: BoardModel
    let display: BoardRowDisplay
    let zoom: Namespace.ID
    @Environment(\.realtimeStatus) private var realtimeStatus
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .footnote) private var addTileWidth = MNSize.addTileWidth
    @State private var viewportWidth: CGFloat = 0
    @State private var position = ScrollPosition(idType: String.self)
    /// The viewer scrolled the row by hand and has not come back to 记一笔: the row stays where it was put.
    @State private var isBrowsing = false
    /// Where the 记一笔 tile lies in the track's content.
    @State private var addTileExtent: ClosedRange<CGFloat>?
    private nonisolated static let content = "record-track"

    var body: some View {
        let end = display.track.endIndex
        let split = display.track.firstIndex(where: \.isDispatchExcluded) ?? end
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: MNSpace.item) {
                cards(display.track[..<split])
                if split < end {
                    Spacer(minLength: 0)
                    cards(display.track[split...])
                }
            }
            .scrollTargetLayout()
            .frame(minWidth: max(0, viewportWidth - 2 * MNSpace.panel), alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, MNSpace.item)
            .padding(.horizontal, MNSpace.panel)
            .coordinateSpace(.named(Self.content))
        }
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(.leading)
        .scrollPosition($position)
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { viewportWidth = $0 }
        .onScrollPhaseChange { _, phase, context in
            switch phase {
            case .interacting:
                isBrowsing = true
            case .idle where isBrowsing:
                let visible = context.geometry.visibleRect
                isBrowsing = addTileExtent.map { !isBackAtAddTile($0, visible: visible.minX ... visible.maxX) } ?? true
            default:
                break
            }
        }
        .onChange(of: display.track.map(\.id), initial: true) { previous, ids in
            // A row that just appeared, or whose day just opened, starts at 记一笔.
            let opens = previous == ids || !previous.contains(TrackItem.add.id)
            let target = trackScrollTarget(display.track, positionedByUser: !opens && isBrowsing)
            scroll(to: target, animated: !opens)
        }
        .onChange(of: model.quickRecordArrival?.waitsForSheet) { _, waitsForSheet in
            guard waitsForSheet == false, let arrival = model.quickRecordArrival else { return }
            let target = trackScrollTarget(display.track, arrivalID: arrival.id, positionedByUser: isBrowsing)
            scroll(to: target, animated: true)
        }
        .background(MNColor.raised)
    }

    /// 记一笔 rests right of the middle, with the last card before it whole; another card moves only as far as it must.
    private func scroll(to target: String?, animated: Bool) {
        guard let target else { return }
        isBrowsing = false
        withAnimation(animated && !reduceMotion ? .smooth(duration: 0.32) : nil) {
            position.scrollTo(id: target, anchor: target == TrackItem.add.id ? UnitPoint(x: 0.6, y: 0.5) : nil)
        }
    }

    private func cards(_ items: ArraySlice<TrackItem>) -> some View {
        ForEach(items) { item in
            trackItem(item)
                .modifier(QuickRecordCardEntrance(itemID: item.id, arrival: model.quickRecordArrival))
        }
    }

    @ViewBuilder private func trackItem(_ item: TrackItem) -> some View {
        switch item {
        case .add:
            addTile
        case let .record(record, _):
            chip(record)
        case let .saving(saving):
            SavingChip(saving: saving, timeZone: model.context.timeZone) {
                model.retrySaving(saving.id)
            }
        }
    }

    private func chip(_ record: WorkRecord) -> some View {
        RecordChip(
            RecordSummary(record),
            timeZone: model.context.timeZone,
            onOpen: { model.openRecord(record) },
            onOpenPayment: { model.openRecord(record, focus: .cardServiceFee) },
        )
        .recordZoomSource(id: RecordRoute.existing(record, isDayClosed: false).id, in: zoom)
    }

    private var addTile: some View {
        Button {
            model.openQuickRecord(for: display.row)
        } label: {
            VStack(spacing: MNSpace.tight) {
                Image(systemName: "plus")
                    .accessibilityHidden(true)
                Text(tr("记一笔"))
            }
        }
        .buttonStyle(.mnTile(dashed: true))
        .frame(width: addTileWidth)
        .onGeometryChange(for: ClosedRange<CGFloat>.self) { proxy in
            let frame = proxy.frame(in: .named(Self.content))
            return frame.minX ... frame.maxX
        } action: { addTileExtent = $0 }
        .disabled(realtimeStatus == .offline)
        .accessibilityLabel(Text(tr("给 %@ 记一笔", display.row.membership.displayName)))
    }
}

/// A quick record being written: the chip with 正在保存…, or, when the result is unknown, a note with 重试.
struct SavingChip: View {
    let saving: SavingRecord
    let timeZone: TimeZone
    let retry: () -> Void
    @ScaledMetric(relativeTo: .subheadline) private var chipHeight = MNSize.chipHeight

    var body: some View {
        if saving.isUncertain {
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                Text(StoreTime.display(saving.summary.start, timeZone: timeZone))
                    .font(MNFont.chip)
                    .foregroundStyle(MNColor.muted)
                    .money()
                Text(tr("保存结果未确认"))
                    .font(MNFont.label.weight(.semibold))
                    .foregroundStyle(MNColor.pendingText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                TextButton(tr("重试"), action: retry)
                    .requiresNetwork()
            }
            .padding(.horizontal, MNSpace.inset)
            .padding(.top, MNSpace.item)
            .frame(width: MNSize.chipWidth, alignment: .leading)
            .frame(minHeight: chipHeight)
            .background(MNColor.pendingBackground, in: .rect(cornerRadius: MNRadius.card))
        } else {
            RecordChip(saving.summary, timeZone: timeZone, isSaving: true, onOpen: {}, onOpenPayment: {})
        }
    }
}

/// 大费 · 小费 · 总收入 of a row (`.emp-f`): the server's row totals, left, center and right.
struct RowTotals: View {
    let statistics: BoardStatistics
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                // One line per total, label left and amount right, so a large amount never wraps inside itself.
                VStack(alignment: .leading, spacing: MNSpace.tight) {
                    ForEach(totals, id: \.label) { total in
                        HStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
                            label(total.label)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            amount(total.cents)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            } else {
                HStack(alignment: .top, spacing: MNSpace.item) {
                    ForEach(Array(totals.enumerated()), id: \.element.label) { index, total in
                        let alignment: HorizontalAlignment = index == 0 ? .leading : index == 1 ? .center : .trailing
                        VStack(alignment: alignment, spacing: 0) {
                            label(total.label)
                            amount(total.cents)
                        }
                        .frame(maxWidth: .infinity, alignment: Alignment(horizontal: alignment, vertical: .top))
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
        .padding(.horizontal, MNSpace.panel)
        .padding(.vertical, MNSpace.item)
    }

    private var totals: [(label: String, cents: Cents)] {
        [
            (tr("大费"), statistics.grossFeeBaseCents),
            (tr("小费"), statistics.totalTipCents),
            (tr("总收入"), statistics.employeeIncomeCents),
        ]
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .font(MNFont.chip)
            .foregroundStyle(MNColor.muted)
    }

    private func amount(_ cents: Cents) -> some View {
        Text(Money.usd(cents))
            .font(MNFont.bodyStrong)
            .foregroundStyle(MNColor.text)
            .money()
            .fixedSize()
    }
}

extension StatusDot.Status {
    /// The dot of a row status worked out by `employeeRowStatus`.
    init(_ kind: StatusDotKind) {
        switch kind {
        case .busy: self = .busy
        case .idle: self = .idle
        case .closed: self = .closed
        case let .issue(text): self = .issue(text)
        }
    }
}
