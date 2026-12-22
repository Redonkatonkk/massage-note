import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// The failed-read notice inside a panel (design doc 5.1): the reason, when the data was last read
/// successfully, and 重试. `LoadableView` draws it; pages do not use it directly.
struct LoadFailureView: View {
    @Environment(\.timeZone) private var timeZone
    let error: AppError
    let lastUpdated: Date?
    let isRetrying: Bool
    let retry: () -> Void

    var body: some View {
        AdaptiveStack(spacing: MNSpace.panel) {
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                Text(error.displayMessage)
                    .font(MNFont.body)
                    .foregroundStyle(MNColor.text)
                if let lastUpdated {
                    Text(tr("上次更新于 %@", StoreTime.display(lastUpdated, timeZone: timeZone)))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .money()
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button(action: retry) {
                HStack(spacing: MNSpace.label) {
                    if isRetrying { ProgressView().controlSize(.mini) }
                    Text(tr("重试"))
                }
            }
            .buttonStyle(.mnSecondary)
            .disabled(isRetrying)
        }
        .padding(MNSpace.panel)
    }
}

#Preview("LoadFailureView") {
    VStack(spacing: MNSpace.panel) {
        Panel {
            LoadFailureView(
                error: AppError(kind: .network, code: AppError.Code.network),
                lastUpdated: Date().addingTimeInterval(-900),
                isRetrying: false,
                retry: {},
            )
        }
        Panel {
            LoadFailureView(
                error: AppError(kind: .forbidden, code: "LOST_CUSTOMER_HISTORY_FORBIDDEN", message: "员工不能查看历史跑客"),
                lastUpdated: nil,
                isRetrying: true,
                retry: {},
            )
        }
        Panel {
            LoadFailureView(
                error: AppError(kind: .server, code: "INTERNAL_ERROR"),
                lastUpdated: Date(),
                isRetrying: false,
                retry: {},
            )
        }
        .dynamicTypeSize(.accessibility2)
    }
    .padding(MNSpace.page)
    .background(MNColor.ground)
}
