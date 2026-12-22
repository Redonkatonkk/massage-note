import MNCore
import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// 项目 (design doc 5.3 item 2): service and price option (or a custom service), start time and customer type,
/// the 不算排工 and 高亮标记 chips, the amount, the commission for owners and managers, the employee, and the line
/// with the list price and the saved wage.
struct RecordServiceSection: View {
    @Bindable var model: RecordFormModel
    @State private var isEditingTime = false

    var body: some View {
        FormSection(tr("项目")) {
            FieldGrid {
                MenuField(
                    label: tr("项目"),
                    title: model.serviceChoiceTitle,
                    choices: model.serviceChoices,
                    selection: model.draft.serviceChoice,
                    onSelect: model.chooseService,
                )
                duration
            }
            if model.draft.serviceChoice == .custom {
                FieldGrid {
                    TextInputField(label: tr("项目名称"), text: Binding { model.draft.serviceName } set: { model.renameService($0) })
                    TextInputField(label: tr("项目简称"), text: Binding { model.draft.serviceShortName } set: { model.renameServiceShort($0) })
                }
            }
            FieldGrid {
                TimeField(
                    label: tr("开始时间"),
                    time: model.draft.start.time,
                    isEditing: $isEditingTime,
                    error: model.timeProblem,
                    hint: model.endTimeText,
                )
                LabeledField(tr("客人")) {
                    CustomerTypeSwitch(selection: $model.draft.customerType)
                }
            }
            if isEditingTime {
                TimeWheel(label: tr("开始时间"), time: model.draft.start.time, onChange: model.changeStart)
            }
            FieldGrid {
                MoneyField(tr("主要项目金额"), value: $model.draft.serviceAmount)
                    .disabled(model.draft.serviceChoice == .unassigned)
                if model.store.canManage {
                    TextInputField(
                        label: tr("提成（%）"),
                        text: $model.draft.serviceCommission,
                        prompt: tr("按规则"),
                        keyboard: .decimalPad,
                        unit: "%",
                    )
                    .disabled(model.draft.serviceChoice == .unassigned)
                }
            }
            if model.store.canManage {
                MenuField(
                    label: tr("所属员工"),
                    title: model.employeeName,
                    choices: model.employeeChoices,
                    selection: model.draft.employeeID,
                    onSelect: { model.draft.employeeID = $0 },
                )
            }
            if let summary = model.serviceSummary {
                Text(summary)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
        } accessory: {
            HStack(spacing: MNSpace.item) {
                Toggle(tr("不算排工"), isOn: Binding { model.isDispatchExcluded } set: { _ in model.toggleDispatchExcluded() })
                Toggle(tr("高亮标记"), isOn: $model.draft.isHighlighted)
            }
            .toggleStyle(.mnChip)
        }
    }

    /// 时长: the catalog's price options, minutes typed for a custom service, or the saved minutes of a record
    /// without a service.
    @ViewBuilder private var duration: some View {
        switch model.draft.serviceChoice {
        case .catalog:
            MenuField(
                label: tr("时长"),
                title: model.priceChoiceTitle,
                choices: model.priceChoices,
                selection: model.draft.priceChoice,
                onSelect: model.chooseServicePrice,
            )
        case .custom:
            TextInputField(
                label: tr("时长（分钟）"),
                text: Binding { model.draft.serviceDuration } set: { model.changeServiceDuration(digitsOnly($0)) },
                keyboard: .numberPad,
            )
        case .unassigned:
            TextInputField(label: tr("时长（分钟）"), text: .constant(model.draft.serviceDuration))
                .disabled(true)
        }
    }
}
