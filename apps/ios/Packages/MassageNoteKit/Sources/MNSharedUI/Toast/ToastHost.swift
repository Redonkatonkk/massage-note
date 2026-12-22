import MNDesignSystem
import MNStrings
import PopupView
import SwiftUI

public extension View {
    /// Draws `center`'s toasts at the top of the screen above this view, plays the success, warning and error
    /// haptics, announces each toast to VoiceOver, and provides the center as `@Environment(ToastCenter.self)`.
    /// Apply it once, at the app's root: the toast floats in its own window, so it stays above sheets and
    /// passes taps through to the page below.
    func toastHost(_ center: ToastCenter) -> some View {
        modifier(ToastHost(center: center))
    }

    /// `toastHost(_:)` with a center this view owns.
    func toastHost() -> some View {
        modifier(OwnedToastHost())
    }
}

private struct OwnedToastHost: ViewModifier {
    @State private var center = ToastCenter()

    func body(content: Content) -> some View {
        content.modifier(ToastHost(center: center))
    }
}

private struct ToastHost: ViewModifier {
    let center: ToastCenter
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .environment(center)
            .popup(item: currentToast) { toast in
                ToastView(toast: toast, center: center)
            } customize: {
                $0.type(.floater(verticalPadding: MNSpace.item, horizontalPadding: MNSpace.page))
                    .position(.top)
                    .appearFrom(reduceMotion ? .fade : .topSlide)
                    .animation(.easeOut(duration: reduceMotion ? 0.15 : 0.2))
                    .closeOnTap(false)
                    .dragToDismiss(true)
                    .allowTapThroughBG(true)
                    .becomesKeyWindow(false)
            }
            .sensoryFeedback(trigger: center.current) { _, toast in
                switch toast?.style {
                case .success: .success
                case .unconfirmed: .warning
                case .error: .error
                case .info, nil: nil
                }
            }
            .onChange(of: center.current) { _, toast in
                guard let toast else { return }
                AccessibilityNotification.Announcement(toast.message).post()
            }
    }

    /// The popup closes the toast by setting this to nil (a swipe up).
    private var currentToast: Binding<Toast?> {
        Binding(get: { center.current }, set: { if $0 == nil { center.dismiss() } })
    }
}

/// A floating card with the message, its optional undo or retry action and a bar that fills until expiry.
struct ToastView: View {
    let toast: Toast
    let center: ToastCenter
    private let progressHeight: CGFloat = 3

    var body: some View {
        let isUndoing = center.undoingID == toast.id
        AdaptiveStack(spacing: MNSpace.item) {
            Label {
                Text(toast.message)
                    .font(MNFont.bodyStrong)
                    .foregroundStyle(MNColor.text)
                    .fixedSize(horizontal: false, vertical: true)
            } icon: {
                Image(systemName: icon)
                    .font(MNFont.bodyStrong)
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
            }
            .accessibilityElement(children: .combine)
            if let undo = toast.undo {
                Button(isUndoing ? undo.runningTitle : undo.title) { center.undo(toast.id) }
                    .buttonStyle(.mnText)
                    .disabled(center.undoingID != nil || !center.allowsUndo)
            }
        }
        .padding(.leading, MNSpace.panel)
        .padding(.trailing, toast.undo == nil ? MNSpace.panel : MNSpace.item)
        .padding(.vertical, MNSpace.tight)
        .frame(minHeight: MNSize.touch + MNSpace.item)
        .padding(.bottom, progressHeight)
        .background(MNColor.surface)
        .overlay(alignment: .bottom) {
            TimelineView(.animation(minimumInterval: 1.0 / 30, paused: isUndoing)) { _ in
                GeometryReader { geometry in
                    Rectangle()
                        .fill(MNColor.dotIdle)
                        .frame(width: geometry.size.width * center.progress(for: toast))
                }
            }
            .frame(height: progressHeight)
            .background(MNColor.positiveBackground)
            .accessibilityHidden(true)
            .allowsHitTesting(false)
        }
        .clipShape(.rect(cornerRadius: 12))
        .shadow(color: MNColor.text.opacity(0.16), radius: 12, y: 5)
    }

    private var icon: String {
        switch toast.style {
        case .info: "info.circle.fill"
        case .success: "checkmark.circle.fill"
        case .unconfirmed: "questionmark.circle.fill"
        case .error: "exclamationmark.triangle.fill"
        }
    }

    private var tint: Color {
        switch toast.style {
        case .info: MNColor.muted
        case .success: MNColor.positive
        case .unconfirmed: MNColor.pendingText
        case .error: MNColor.negative
        }
    }
}

#Preview("Toast") {
    @Previewable @State var center = ToastCenter()
    VStack(spacing: MNSpace.panel) {
        SecondaryButton("记工已保存") { center.show("记工已保存", style: .success) }
        SecondaryButton("已复制") { center.show("已复制") }
        SecondaryButton("保存失败") { center.show("保存失败：网络已断开，请联网后再试。", style: .error) }
        SecondaryButton("删除") {
            center.showUndo("记工已删除") {
                try? await Task.sleep(for: .seconds(1))
                center.show("删除已撤销", style: .success)
            }
        }
        SecondaryButton("结果未确认") {
            center.showRetry("网络不稳定，结果未确认") { try? await Task.sleep(for: .seconds(1)) }
        }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(MNColor.ground)
    .toastHost(center)
}
