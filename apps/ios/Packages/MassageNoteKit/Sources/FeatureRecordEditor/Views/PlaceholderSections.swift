import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// A saved placeholder (tech spec 9.6): it holds a time and can only be deleted; the caller's 撤销 restores it.
struct SavedPlaceholderSection: View {
    let model: RecordFormModel

    var body: some View {
        FormSection(tr("占位")) {
            LabeledValue(tr("开始时间"), value: model.draft.start.time.display)
            Text(tr("占位只能删除，不能编辑。"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        }
    }
}

/// A new placeholder from the quick-record sheet's 占位 mode (tech spec 9.5): only the start time is chosen, and
/// saving sends nothing but the employee and the time.
struct NewPlaceholderSection: View {
    let model: RecordFormModel
    @State private var isEditingTime = false

    var body: some View {
        FormSection(tr("占位")) {
            WorkTimeField(
                tr("开始时间"),
                time: model.draft.start.time,
                isEditing: $isEditingTime,
            )
            if isEditingTime {
                WorkTimePicker(time: model.draft.start.time, onChange: model.changeStart)
            }
            Text(tr("占位只记员工和时间，之后只能删除。"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
        }
    }
}
