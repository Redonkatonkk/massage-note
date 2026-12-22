import MNSharedUI
import SwiftUI

/// The whole sign-in and registration flow (tech spec 7.4, 9.2), with its own `NavigationStack`: the phone page,
/// then the password, SMS code, registration or set-password page. When a sign-in endpoint returns a session it
/// stores it (`authSession.store`) and calls `appActions.reloadAccount()`, after which AppFeature leaves the flow.
public struct AuthFlowView: View {
    @State private var model: AuthFlowModel
    @Environment(\.appActions) private var appActions

    public init() {
        _model = State(initialValue: AuthFlowModel())
    }

    init(model: AuthFlowModel) {
        _model = State(initialValue: model)
    }

    public var body: some View {
        NavigationStack(path: Binding(get: { model.path }, set: { model.setPath($0) })) {
            PhoneStepView(model: model)
                .navigationDestination(for: AuthStep.self) { step in
                    switch step {
                    case .password: PasswordStepView(model: model)
                    case .code: CodeStepView(model: model)
                    case .register: NewPasswordStepView(model: model, kind: .register)
                    case .setupPassword: NewPasswordStepView(model: model, kind: .setupPassword)
                    }
                }
        }
        .onAppear { model.appActions = appActions }
        .onChange(of: model.error) { _, error in
            if let error { AccessibilityNotification.Announcement(error.message).post() }
        }
    }
}

#Preview("Sign-in flow") {
    AuthFlowView(model: AuthPreview.model())
}
