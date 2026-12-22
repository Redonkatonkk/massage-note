import MNCore
import MNDesignSystem
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The top of the board (design doc 5.1, mockup `.context` + `.titlerow`): the store name, a menu to switch
/// stores when the account has others, and the sync status; then 今日记工 / 历史记工 / 未来记工 with the date button
/// that opens the month calendar, and on another day a line about it with 返回今天.
struct BoardHeader: View {
    let model: BoardModel
    @Environment(\.realtimeStatus) private var realtimeStatus
    @Environment(\.appActions) private var appActions

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PageContext {
                storeName
            } trailing: {
                SyncStatusView(realtimeStatus)
            }
            PageHeader(model.title) {
                if model.canManage, model.board.value != nil {
                    BoardMoreMenu(model: model)
                }
            }
            // The menu's height, also for an employee and while the board loads, so the date keeps its place.
            .frame(minHeight: MNSize.touch)
            AdaptiveStack(spacing: MNSpace.item) {
                BoardDateButton(date: model.selectedDate) { model.openCalendar() }
                if model.selectedDate != model.today {
                    TextButton(tr("返回今天"), showsChevron: true) {
                        Task { await model.select(model.today) }
                    }
                }
            }
            .padding(.top, MNSpace.tight)
            if let hint = model.dateHint {
                Text(hint)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
            }
        }
    }

    @ViewBuilder private var storeName: some View {
        let others = model.context.otherMemberships
        if others.isEmpty {
            Text(model.context.storeName)
                .lineLimit(1)
        } else {
            Menu {
                ForEach(others) { membership in
                    Button(membership.store.name) {
                        Task { await appActions.switchStore(membership.store.id) }
                    }
                }
            } label: {
                HStack(spacing: MNSpace.tight) {
                    Text(model.context.storeName)
                        .lineLimit(1)
                    Chevron(.down)
                }
                .touchTarget()
            }
            .foregroundStyle(MNColor.muted)
            .accessibilityLabel(Text(tr("切换店铺，当前 %@", model.context.storeName)))
        }
    }
}

/// The date has its own leading row, with a single-line label at regular text sizes.
private struct BoardDateButton: View {
    let date: BusinessDate
    let action: () -> Void

    var body: some View {
        let chinese = MNStrings.isChinese
        let day = Text(DateDisplay.monthDay(date, chinese: chinese))
            .font(MNFont.bodyStrong)
            .foregroundStyle(MNColor.text)
            .money()
        let weekday = Text(DateDisplay.weekdayName(date.weekdayIndex, chinese: chinese))
            .font(MNFont.label)
            .foregroundStyle(MNColor.muted)
        return Button(action: action) {
            HStack(spacing: MNSpace.item) {
                Image(systemName: "calendar")
                    .foregroundStyle(MNColor.muted)
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: MNSpace.label) {
                        day
                        weekday
                    }
                    .fixedSize()
                    VStack(alignment: .leading, spacing: MNSpace.tight) {
                        day
                        weekday
                    }
                }
                Chevron(.down)
                    .foregroundStyle(MNColor.muted)
            }
            .padding(.horizontal, MNSpace.panel)
            .padding(.vertical, MNSpace.tight)
            .frame(minHeight: MNSize.touch)
            .background(MNColor.surface, in: .capsule)
            .overlay { Capsule().strokeBorder(MNColor.control) }
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(tr("营业日 %@", DateDisplay.day(date, chinese: chinese))))
        .accessibilityHint(Text(tr("打开月历选择日期")))
    }
}

/// The month calendar behind the date button (design doc 6 "月历"): closed days show their revenue, days with
/// unclosed work a dot. Employees cannot pick a future day. Each month shown is read once per store and month.
struct BoardCalendarSheet: View {
    @Bindable var model: BoardModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                BusinessCalendarView(
                    month: $model.calendarMonth,
                    marks: model.calendarMarks,
                    range: model.calendarRange,
                    selection: model.selectedDate,
                    isLoading: model.calendarLoading,
                ) { date in
                    Task { await model.select(date) }
                }
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .navigationTitle(tr("选择营业日"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("关闭")) { dismiss() }
                }
                if model.selectedDate != model.today {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(tr("返回今天")) {
                            Task { await model.select(model.today) }
                        }
                    }
                }
            }
        }
        .task(id: model.calendarMonth.monthKey) {
            await model.loadCalendarMonth()
        }
    }
}
