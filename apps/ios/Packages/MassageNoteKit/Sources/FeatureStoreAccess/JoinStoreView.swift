import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// Join a store by its 6-digit code (tech spec 9.3). After an auto-matched join it calls `appActions.switchStore(storeID)`;
/// "检查审批结果" calls `appActions.reloadAccount()` and switches when the store is in the new memberships.
/// - Parameters:
///   - defaultDisplayName: prefilled display name (the account's first name).
///   - isRoot: true when it is the whole screen of the no-store phase (shows the privacy policy, sign-out and the
///     language entry); false when pushed from Profile → My stores.
public struct JoinStoreView: View {
    @State private var model: JoinStoreModel
    @Environment(\.appActions) private var appActions
    @Environment(ToastCenter.self) private var toasts: ToastCenter?
    private let accountDeletion: JoinStoreAccountDeletion?

    public init(defaultDisplayName: String, isRoot: Bool) {
        _model = State(initialValue: JoinStoreModel(defaultDisplayName: defaultDisplayName, isRoot: isRoot))
        accountDeletion = nil
    }

    /// The no-store screen with a `删除账号` link under `退出账号` that pushes `accountDeletion()` on the page's own
    /// stack. AppFeature passes FeatureProfile's `DeleteAccountView` (this module cannot import it): an account
    /// without a store has no 我的 tab, yet App Store guideline 5.1.1(v) requires deletion inside the app. Only the
    /// root screen (`isRoot`) shows the link.
    public init(
        defaultDisplayName: String,
        isRoot: Bool,
        @ViewBuilder accountDeletion: @escaping () -> some View,
    ) {
        _model = State(initialValue: JoinStoreModel(defaultDisplayName: defaultDisplayName, isRoot: isRoot))
        self.accountDeletion = JoinStoreAccountDeletion { AnyView(accountDeletion()) }
    }

    init(model: JoinStoreModel, accountDeletion: JoinStoreAccountDeletion? = nil) {
        _model = State(initialValue: model)
        self.accountDeletion = accountDeletion
    }

    public var body: some View {
        Group {
            if model.isRoot {
                NavigationStack { JoinStoreContent(model: model) }
            } else {
                JoinStoreContent(model: model)
            }
        }
        .environment(\.joinStoreAccountDeletion, accountDeletion)
        .onAppear {
            model.appActions = appActions
            if let toasts { model.toasts = toasts }
        }
        .onChange(of: model.error) { _, error in
            if let error { AccessibilityNotification.Announcement(error.message).post() }
        }
        .onChange(of: model.approvalNotice) { _, notice in
            if let notice { AccessibilityNotification.Announcement(notice).post() }
        }
    }
}

/// The account deletion page the root screen links to (see `JoinStoreView.init(defaultDisplayName:isRoot:accountDeletion:)`).
struct JoinStoreAccountDeletion {
    let destination: () -> AnyView
}

extension EnvironmentValues {
    @Entry var joinStoreAccountDeletion: JoinStoreAccountDeletion?
}

/// The page of the current step inside `JoinStorePage`.
private struct JoinStoreContent: View {
    @Bindable var model: JoinStoreModel

    var body: some View {
        switch model.step {
        case .enterCode:
            StoreCodeStep(model: model)
        case let .confirm(target):
            ConfirmStoreStep(model: model, target: target)
        case let .waiting(target):
            WaitingApprovalStep(model: model, target: target)
        case let .joined(target):
            JoinedStoreStep(model: model, target: target)
        }
    }
}

#Preview("Code, root") {
    JoinStoreView(model: JoinStorePreview.model(isRoot: true))
        .toastHost()
}

#Preview("Code, root with account deletion") {
    JoinStoreView(
        model: JoinStorePreview.model(isRoot: true),
        accountDeletion: JoinStoreAccountDeletion { AnyView(Text(verbatim: "DeleteAccountView")) },
    )
    .toastHost()
}

#Preview("Code, pushed from Profile") {
    NavigationStack {
        JoinStoreView(model: JoinStorePreview.model(isRoot: false))
    }
    .toastHost()
}

#Preview("Confirm") {
    JoinStoreView(model: JoinStorePreview.model(isRoot: true, step: .confirm(JoinStorePreview.target)))
        .toastHost()
}

#Preview("Waiting") {
    JoinStoreView(model: JoinStorePreview.model(isRoot: true, step: .waiting(JoinStorePreview.target)))
        .toastHost()
}

#Preview("Joined") {
    JoinStoreView(model: JoinStorePreview.model(isRoot: false, step: .joined(JoinStorePreview.target)))
        .toastHost()
}

#Preview("Confirm, accessibility size") {
    JoinStoreView(model: JoinStorePreview.model(isRoot: true, step: .confirm(JoinStorePreview.target)))
        .toastHost()
        .dynamicTypeSize(.accessibility3)
}
