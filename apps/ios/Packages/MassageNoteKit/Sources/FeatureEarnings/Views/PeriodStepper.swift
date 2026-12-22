import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// The ‹ date › row of the mockup: two outlined chevron buttons around a full-width middle (the date button that
/// opens the calendar, or the month title). The chevrons have 44 pt hit areas and spoken labels.
struct PeriodStepper<Middle: View>: View {
    let previousLabel: String
    let nextLabel: String
    let canGoBack: Bool
    let canGoForward: Bool
    let onPrevious: () -> Void
    let onNext: () -> Void
    @ViewBuilder let middle: () -> Middle

    var body: some View {
        HStack(spacing: MNSpace.item) {
            step(.left, label: previousLabel, enabled: canGoBack, action: onPrevious)
            middle()
                .frame(maxWidth: .infinity)
            step(.right, label: nextLabel, enabled: canGoForward, action: onNext)
        }
    }

    private func step(_ direction: Chevron.Direction, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Chevron(direction)
        }
        .buttonStyle(.mnSecondary)
        .disabled(!enabled)
        .accessibilityLabel(Text(label))
    }
}

/// The day stepper: 前一天, the date (opens the calendar), 后一天 (disabled on today).
struct DayStepper: View {
    let model: EarningsModel

    var body: some View {
        PeriodStepper(
            previousLabel: tr("前一天"),
            nextLabel: tr("后一天"),
            canGoBack: model.canGoToPreviousDay,
            canGoForward: model.canGoToNextDay,
            onPrevious: { model.stepDay(by: -1) },
            onNext: { model.stepDay(by: 1) },
        ) {
            SecondaryButton(DateDisplay.day(model.date, chinese: MNStrings.isChinese), chevron: .down, fullWidth: true) {
                model.openCalendar()
            }
            .accessibilityHint(Text(tr("查看营业日")))
        }
    }
}

/// The month stepper of the month view: 上个月, the month, 下个月 (disabled on the current month).
struct MonthStepper: View {
    let model: EarningsModel

    var body: some View {
        PeriodStepper(
            previousLabel: tr("上个月"),
            nextLabel: tr("下个月"),
            canGoBack: model.canGoToPreviousMonth,
            canGoForward: model.canGoToNextMonth,
            onPrevious: { model.stepMonth(by: -1) },
            onNext: { model.stepMonth(by: 1) },
        ) {
            Text(DateDisplay.month(model.month, chinese: MNStrings.isChinese))
                .font(MNFont.bodyStrong)
                .foregroundStyle(MNColor.text)
                .money()
                .accessibilityAddTraits(.isHeader)
        }
    }
}
