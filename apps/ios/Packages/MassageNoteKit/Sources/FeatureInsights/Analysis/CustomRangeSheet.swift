import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// The custom dates of the analysis page (web `开始日期` / `结束日期` / `应用日期段`): two system date pickers, the end
/// no later than the store's current business day, the start no later than the end.
struct CustomRangeSheet: View {
    @Bindable var model: AnalysisModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    Panel(separated: true) {
                        dateRow(tr("开始日期"), date: $model.customFrom, upTo: model.customTo)
                        dateRow(tr("结束日期"), date: $model.customTo, upTo: model.today)
                    }
                    if !model.isCustomRangeValid {
                        Text(tr("开始日期不能晚于结束日期"))
                            .font(MNFont.label)
                            .foregroundStyle(MNColor.negative)
                    }
                }
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .navigationTitle(tr("自定义日期"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("取消")) { dismiss() }
                }
            }
            .bottomActionBar {
                PrimaryButton(tr("应用日期段")) { model.applyCustomRange() }
                    .disabled(!model.isCustomRangeValid)
            }
        }
        .presentationDetents([.medium, .large])
    }

    /// One date row. The picker works on UTC midnights so the chosen calendar day is the business date.
    private func dateRow(_ title: String, date: Binding<BusinessDate>, upTo latest: BusinessDate) -> some View {
        ListRow(title) {
            DatePicker(
                title,
                selection: Binding(get: { date.wrappedValue.utcMidnight }, set: { date.wrappedValue = .init(utcMidnightOf: $0) }),
                in: ...latest.utcMidnight,
                displayedComponents: .date,
            )
            .labelsHidden()
            .environment(\.timeZone, .utcCalendarZone)
            .environment(\.locale, MNStrings.locale)
        }
    }
}

extension BusinessDate {
    /// The calendar day of a UTC-midnight `Date` from a date picker that runs in UTC.
    init(utcMidnightOf date: Date) {
        self = BusinessDate.today(in: .utcCalendarZone, now: date)
    }
}

extension TimeZone {
    /// UTC, the zone `BusinessDate.utcMidnight` uses.
    static let utcCalendarZone = TimeZone(identifier: "UTC") ?? .gmt
}
