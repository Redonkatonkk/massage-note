import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// `员工小计` (web `employee-subtotal-section.tsx`): per member the record count, how the service-fee base is made,
/// the commission rate, and service wages + tips = period earnings, all from the server with cents. The web's SMS
/// sending and drill-down details are not part of the App (tech spec 9.10).
struct EmployeeSubtotalsPanel: View {
    let employees: [EmployeeSubtotal]

    var body: some View {
        Panel(tr("员工小计"), separated: true) {
            if employees.isEmpty {
                EmptyStateView(tr("当前筛选范围没有员工记工。"))
            } else {
                ForEach(employees) { employee in
                    EmployeeSubtotalRow(employee: employee)
                }
            }
        }
    }
}

private struct EmployeeSubtotalRow: View {
    let employee: EmployeeSubtotal

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            HStack(alignment: .firstTextBaseline, spacing: MNSpace.item) {
                Text(employee.name)
                    .font(MNFont.panelTitle)
                    .foregroundStyle(MNColor.text)
                Spacer(minLength: MNSpace.item)
                Text(employee.records)
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
            Text(employee.base)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .money()
            Text(employee.rate)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .money()
            AdaptiveStack(alignment: .top, spacing: MNSpace.panel) {
                value(tr("大费工资"), employee.wage)
                value(tr("小费工资"), employee.tips)
                value(tr("阶段总收入"), employee.income)
            }
            .padding(.top, MNSpace.tight)
        }
        .padding(MNSpace.panel)
        .accessibilityElement(children: .combine)
    }

    private func value(_ label: String, _ amount: String) -> some View {
        LabeledValue(label, value: amount, size: .compact)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
