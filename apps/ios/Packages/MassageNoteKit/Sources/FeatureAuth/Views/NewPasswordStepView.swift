import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// The page after a verified code that still needs a form: `新用户注册` (first name, last name, password) for a new
/// number, `设置登录密码` for an old account without a password. Both ask for the password twice.
struct NewPasswordStepView: View {
    enum Kind {
        case register
        case setupPassword
    }

    @Bindable var model: AuthFlowModel
    let kind: Kind
    @Environment(\.isOffline) private var isOffline
    @FocusState private var focus: AuthField?

    var body: some View {
        AuthPage(
            kind == .register ? tr("新用户注册") : tr("设置登录密码"),
            subtitle: kind == .register ? tr("填写姓名并设置密码") : tr("验证码已通过。设置密码后，以后可以直接用密码登录。"),
            primaryTitle: primaryTitle,
            formError: model.errorMessage(for: .form),
            isBusy: model.isBusy,
            primaryAction: submit,
        ) {
            if kind == .register {
                field(tr("名"), .firstName, text: $model.firstName, content: .givenName)
                field(tr("姓"), .lastName, text: $model.lastName, content: .familyName)
            }
            passwordField(tr("设置密码"), .newPassword, text: $model.newPassword, hint: tr("8 至 72 个字符"))
            passwordField(tr("再次输入密码"), .passwordAgain, text: $model.passwordAgain)
        }
        .disabled(model.isBusy)
        .onChange(of: model.firstName) { model.edited(.firstName) }
        .onChange(of: model.lastName) { model.edited(.lastName) }
        .onChange(of: model.newPassword) { model.edited(.newPassword) }
        .onChange(of: model.passwordAgain) { model.edited(.passwordAgain) }
        .navigationBarBackButtonHidden(model.isBusy)
        .onAppear { focus = kind == .register ? .firstName : .newPassword }
    }

    private var primaryTitle: String {
        if model.running == .register || model.running == .setupPassword { return tr("正在保存…") }
        return kind == .register ? tr("完成注册并登录") : tr("保存密码并登录")
    }

    private func field(_ label: String, _ field: AuthField, text: Binding<String>, content: UITextContentType) -> some View {
        let error = model.errorMessage(for: field)
        return LabeledField(label, error: error) {
            TextField(label, text: text, prompt: Text(verbatim: ""))
                .textContentType(content)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .submitLabel(.next)
                .focused($focus, equals: field)
                .onSubmit { focus = field == .firstName ? .lastName : .newPassword }
                .inputChrome(isFocused: focus == field, isInvalid: error != nil)
        }
    }

    private func passwordField(_ label: String, _ field: AuthField, text: Binding<String>, hint: String? = nil) -> some View {
        let error = model.errorMessage(for: field)
        return LabeledField(label, hint: hint, error: error) {
            SecureField(label, text: text, prompt: Text(verbatim: ""))
                .textContentType(.newPassword)
                .submitLabel(field == .newPassword ? .next : .go)
                .focused($focus, equals: field)
                .onSubmit {
                    if field == .newPassword { focus = .passwordAgain } else { submit() }
                }
                .inputChrome(isFocused: focus == field, isInvalid: error != nil)
        }
    }

    private func submit() {
        guard !isOffline else { return }
        switch kind {
        case .register: Task { await model.finishRegistration() }
        case .setupPassword: Task { await model.finishPasswordSetup() }
        }
    }
}

#Preview("Register") {
    NavigationStack {
        NewPasswordStepView(
            model: AuthPreview.model([.register], account: AccountStatus(exists: false, hasPassword: false)),
            kind: .register,
        )
    }
}

#Preview("Set password") {
    NavigationStack {
        NewPasswordStepView(
            model: AuthPreview.model([.setupPassword], account: AccountStatus(exists: true, hasPassword: false)),
            kind: .setupPassword,
        )
    }
}
