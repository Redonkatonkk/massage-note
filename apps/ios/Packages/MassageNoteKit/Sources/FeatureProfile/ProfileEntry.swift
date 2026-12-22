import FeatureStoreAccess
import MNSession
import MNSharedUI
import SwiftUI

/// The 我的 tab root (tech spec 9.13, design doc 6), with its own `NavigationStack`. Reads the open store from
/// `StoreContext`, toasts from `ToastCenter` and sign-out and store switches from `\.appActions`.
public struct ProfileRootView: View {
    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts

    public init() {}

    public var body: some View {
        ProfileStack(model: ProfileModel(context: context, toasts: toasts))
            .id(ObjectIdentifier(context))
    }
}

/// The stack of the tab: the profile page and the pages it pushes.
struct ProfileStack: View {
    @State private var model: ProfileModel
    @Environment(ToastCenter.self) private var toasts

    init(model: ProfileModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        NavigationStack(path: $model.path) {
            ProfileView(model: model)
                .navigationDestination(for: ProfileRoute.self) { route in
                    destination(route)
                }
        }
    }

    @ViewBuilder
    private func destination(_ route: ProfileRoute) -> some View {
        switch route {
        case .name:
            NameEditView(model: nameModel())
        case .password:
            PasswordEditView(model: passwordModel())
        case .joinStore:
            JoinStoreView(defaultDisplayName: model.joinDisplayName, isRoot: false)
        case .assistantConsent:
            AssistantConsentPage(model: model)
        case .deleteAccount:
            DeleteAccountView()
        }
    }

    private func nameModel() -> NameEditModel {
        let me = model.account.value
        let name = NameEditModel(firstName: me?.firstName, lastName: me?.lastName, toasts: toasts)
        name.onSaved = { [model] saved in model.nameSaved(saved) }
        return name
    }

    private func passwordModel() -> PasswordEditModel {
        let password = PasswordEditModel(hasPassword: model.account.value?.hasPassword ?? false, toasts: toasts)
        password.onSaved = { [model] response in model.passwordSaved(response) }
        return password
    }
}
