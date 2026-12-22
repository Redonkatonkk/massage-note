import Foundation
import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI
import UniformTypeIdentifiers

/// One employee: name (with the drag handle on an editable full-time row) above the Monday–Sunday checks.
///
/// Reordering: touch and hold the name line and drag it over another full-time row; the row takes that
/// place at once (web `move` on pointer move). The handle is also a menu with 上移 / 下移, which is how
/// VoiceOver and Switch Control users reorder (the web's arrow keys on the handle).
struct WeeklyDispatchRowView: View {
    let row: WeeklyDispatchModel.Row
    let model: WeeklyDispatchModel
    let isReorderable: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            header
            WeeklyDayToggles(row: row, model: model)
        }
        .padding(.horizontal, MNSpace.panel)
        .padding(.vertical, MNSpace.item)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MNColor.surface)
        .modifier(DropTarget(row: row, model: model, isEnabled: isReorderable, reduceMotion: reduceMotion))
    }

    private var header: some View {
        HStack(spacing: MNSpace.item) {
            if isReorderable {
                handle
            }
            Text(row.name)
                .font(MNFont.bodyStrong)
                .foregroundStyle(MNColor.text)
                .frame(maxWidth: .infinity, alignment: .leading)
            if model.rotationEnabled, row.employment == .notSet {
                StatusPill(tr("未设置"), tone: .pending)
            }
        }
        .frame(minHeight: MNSize.touch)
        .contentShape(Rectangle())
        .modifier(DragSource(row: row, model: model, isEnabled: isReorderable))
    }

    private var handle: some View {
        Menu {
            Button(tr("上移")) { animate { model.moveUp(row.id) } }
                .disabled(!model.canMove(row.id, by: -1))
            Button(tr("下移")) { animate { model.moveDown(row.id) } }
                .disabled(!model.canMove(row.id, by: 1))
        } label: {
            Image(systemName: "line.3.horizontal")
                .font(MNFont.body)
                .foregroundStyle(MNColor.muted)
                .touchTarget()
        }
        .disabled(!model.canReorder)
        .accessibilityLabel(tr("调整 %@ 的全职顺序", row.name))
    }

    private func animate(_ change: () -> Void) {
        if reduceMotion {
            change()
        } else {
            withAnimation(.snappy) { change() }
        }
    }
}

/// The seven day checks. Seven across when they fit, else four per line (large text sizes, small phones).
private struct WeeklyDayToggles: View {
    let row: WeeklyDispatchModel.Row
    let model: WeeklyDispatchModel

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) { toggles }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 4), spacing: 0) { toggles }
        }
    }

    private var toggles: some View {
        let symbols = DateDisplay.weekdaySymbols(chinese: MNStrings.isChinese)
        return ForEach(0 ..< 7, id: \.self) { day in
            Toggle(isOn: Binding(
                get: { model.isScheduled(weekday: day, memberID: row.id) },
                set: { _ in model.toggle(weekday: day, memberID: row.id) },
            )) {
                Text(symbols[day])
            }
            .toggleStyle(WeeklyDayToggleStyle(isSelectedDay: day == model.selectedWeekday))
            .disabled(model.isSaving)
            .accessibilityLabel(row.name + " " + weekdayName(day))
        }
    }

    /// The web's column headers (`星期一` … `星期日`), for VoiceOver.
    private func weekdayName(_ day: Int) -> String {
        switch day {
        case 0: tr("星期一")
        case 1: tr("星期二")
        case 2: tr("星期三")
        case 3: tr("星期四")
        case 4: tr("星期五")
        case 5: tr("星期六")
        default: tr("星期日")
        }
    }
}

/// Starts a drag of a full-time row from its name line.
private struct DragSource: ViewModifier {
    let row: WeeklyDispatchModel.Row
    let model: WeeklyDispatchModel
    let isEnabled: Bool

    func body(content: Content) -> some View {
        if isEnabled {
            content.onDrag {
                model.beginDrag(row.id)
                return NSItemProvider(object: row.name as NSString)
            } preview: {
                Text(row.name)
                    .font(MNFont.bodyStrong)
                    .foregroundStyle(MNColor.text)
                    .padding(.horizontal, MNSpace.panel)
                    .frame(minHeight: MNSize.touch)
                    .background(MNColor.surface, in: .rect(cornerRadius: MNRadius.card))
            }
        } else {
            content
        }
    }
}

/// Lets a dragged full-time row take this row's place.
private struct DropTarget: ViewModifier {
    let row: WeeklyDispatchModel.Row
    let model: WeeklyDispatchModel
    let isEnabled: Bool
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        if isEnabled {
            content.onDrop(of: [.text], delegate: WeeklyDispatchDropDelegate(target: row.id, model: model, reduceMotion: reduceMotion))
        } else {
            content
        }
    }
}

private struct WeeklyDispatchDropDelegate: DropDelegate {
    let target: String
    let model: WeeklyDispatchModel
    let reduceMotion: Bool

    func validateDrop(info _: DropInfo) -> Bool {
        model.draggingID != nil
    }

    func dropEntered(info _: DropInfo) {
        if reduceMotion {
            model.dragEntered(target)
        } else {
            withAnimation(.snappy) { model.dragEntered(target) }
        }
    }

    func dropUpdated(info _: DropInfo) -> DropProposal? {
        DropProposal(operation: .move)
    }

    func performDrop(info _: DropInfo) -> Bool {
        model.endDrag()
        return true
    }
}
