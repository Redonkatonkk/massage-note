import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// `密码登录` for an account that has a password; `使用验证码登录` switches to an SMS code.
struct PasswordStepView: View {
    @Bindable var model: AuthFlowModel
    @Environment(\.isOffline) private var isOffline
    @FocusState private var isFocused: Bool

    var body: some View {
        let error = model.errorMessage(for: .password)
        AuthPage(
            tr("密码登录"),
            subtitle: tr("账号") + " " + model.phoneDisplay,
            primaryTitle: model.running == .password ? tr("正在登录…") : tr("密码登录"),
            formError: model.errorMessage(for: .form),
            isBusy: model.isBusy,
            primaryAction: signIn,
        ) {
            LabeledField(tr("密码"), error: error) {
                SecureField(tr("密码"), text: $model.password, prompt: Text(verbatim: ""))
                    .textContentType(.password)
                    .submitLabel(.go)
                    .focused($isFocused)
                    .onSubmit(signIn)
                    .inputChrome(isFocused: isFocused, isInvalid: error != nil)
                    .disabled(model.isBusy)
            }
        } footer: {
            AdaptiveStack(spacing: MNSpace.item) {
                TextButton(tr("修改号码")) { model.changeNumber() }
                    .frame(maxWidth: .infinity, alignment: .leading)
                TextButton(tr("使用验证码登录")) { Task { await model.useCode() } }
                    .requiresNetwork()
            }
            .disabled(model.isBusy)
            SMSNotice()
        }
        .onChange(of: model.password) { model.edited(.password) }
        .navigationBarBackButtonHidden(model.isBusy)
        .onAppear { isFocused = true }
    }

    private func signIn() {
        guard !isOffline else { return }
        Task { await model.signInWithPassword() }
    }
}

#Preview("Password") {
    NavigationStack {
        PasswordStepView(model: AuthPreview.model([.password], account: AccountStatus(exists: true, hasPassword: true)))
    }
}
