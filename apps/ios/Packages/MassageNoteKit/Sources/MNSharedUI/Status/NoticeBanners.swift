import Foundation
import MNDesignSystem
import MNStrings
import SwiftUI

public extension View {
    /// Apply to a button or menu action that sends a request. Idle forms and navigation stay available.
    func requiresNetwork() -> some View {
        modifier(RequiresNetwork())
    }

    /// Apply once at the app root and again in sheets or covers with their own safe area.
    func offlineNotice() -> some View {
        modifier(OfflineNoticeInset())
    }
}

private struct RequiresNetwork: ViewModifier {
    @Environment(\.isOffline) private var isOffline

    func body(content: Content) -> some View {
        content.disabled(isOffline)
    }
}

private struct OfflineNoticeInset: ViewModifier {
    @Environment(\.isOffline) private var isOffline

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .top, spacing: 0) {
            if isOffline {
                OfflineNotice()
                    .padding(.horizontal, MNSpace.page)
                    .padding(.vertical, MNSpace.item)
                    .background(MNColor.ground)
            }
        }
    }
}

/// The notice shown while the phone is offline (design doc 5.1: no offline bookkeeping). It only explains;
/// the page disables its write buttons itself. The default text is the web's offline notice
/// (`apps/web/app/network-status.tsx`).
public struct OfflineNotice: View {
    private let message: String

    /// `message` replaces the default reason, e.g. to name what is disabled on this page.
    public init(_ message: String = tr("网络已断开。当前不能新增、修改或结算；请保留本页，联网后再提交。")) {
        self.message = message
    }

    public var body: some View {
        BannerText(message)
    }
}

/// The app-wide notice while the cloud database quota is used up (`AppError.Kind.servicePaused`, tech spec 4.8):
/// the web's wording with the resume time in 24-hour `HH:mm` on the phone's clock (`apps/web/lib/service-pause.ts`).
/// Text only; `AppFeature` decides when to show it and removes it after any request succeeds.
public struct ServicePausedBanner: View {
    private let resumesAt: Date

    public init(resumesAt: Date) {
        self.resumesAt = resumesAt
    }

    public var body: some View {
        BannerText(MNStrings.servicePauseMessage(resumesAt: resumesAt))
    }
}

/// A full-width block of 13 pt text on `MNColor.negativeBackground`: something stops the app from working.
private struct BannerText: View {
    private let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(MNFont.label.weight(.medium))
            .foregroundStyle(MNColor.negative)
            .money()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: MNSize.touch, alignment: .leading)
            .padding(.horizontal, MNSpace.panel)
            .padding(.vertical, MNSpace.item)
            .background(MNColor.negativeBackground, in: .rect(cornerRadius: MNRadius.card))
            .accessibilityElement(children: .combine)
    }
}

#Preview("Notices") {
    VStack(spacing: MNSpace.panel) {
        OfflineNotice()
        ServicePausedBanner(resumesAt: Date().addingTimeInterval(3 * 3600))
        OfflineNotice("网络已断开，暂时不能卖卡。")
            .dynamicTypeSize(.accessibility2)
    }
    .padding(MNSpace.page)
    .background(MNColor.ground)
}
