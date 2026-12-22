import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The `修改密码` / `首次设置密码` page (profile-page-client.tsx): the current password when the account has one, the
/// new password twice.
struct PasswordEditView: View {
    @State private var model: PasswordEditModel
    @FocusState private var focus: AccountField?
    @Environment(\.isOffline) private var isOffline

    init(model: PasswordEditModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        ScrollView {
            Panel {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    if model.hasPassword {
                        field(tr("当前密码"), .currentPassword, text: $model.currentPassword, content: .password)
                    }
                    field(tr("新密码"), .newPassword, text: $model.newPassword, hint: tr("8 至 72 个字符"), content: .newPassword)
                    field(tr("再次输入新密码"), .passwordAgain, text: $model.passwordAgain, content: .newPassword)
                    if let message = model.errorMessage(for: .form) {
                        FormNotice(message)
                    }
                }
                .padding(MNSpace.panel)
            }
            .padding(MNSpace.page)
        }
        .background(MNColor.ground)
        .scrollDismissesKeyboard(.interactively)
        .disabled(model.isSaving)
        .bottomActionBar {
            Button(buttonTitle, action: save)
                .buttonStyle(.mnPrimary)
                .disabled(model.isSaving)
                .requiresNetwork()
        }
        .navigationTitle(model.title)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(model.isSaving)
        .onChange(of: model.currentPassword) { model.edited() }
        .onChange(of: model.newPassword) { model.edited() }
        .onChange(of: model.passwordAgain) { model.edited() }
        .onChange(of: model.error) { _, error in
            if let error { AccessibilityNotification.Announcement(error.message).post() }
        }
        .onAppear { focus = model.hasPassword ? .currentPassword : .newPassword }
    }

    private var buttonTitle: String {
        if model.isSaving { return tr("正在更新…") }
        if model.offersRetry { return tr("重试") }
        return model.hasPassword ? tr("确认修改密码") : tr("设置密码")
    }

    private func field(
        _ label: String,
        _ field: AccountField,
        text: Binding<String>,
        hint: String? = nil,
        content: UITextContentType,
    ) -> some View {
        let error = model.errorMessage(for: field)
        return LabeledField(label, hint: hint, error: error) {
            SecureField(label, text: text, prompt: Text(verbatim: ""))
                .textContentType(content)
                .submitLabel(field == .passwordAgain ? .go : .next)
                .focused($focus, equals: field)
                .onSubmit { next(after: field) }
                .inputChrome(isFocused: focus == field, isInvalid: error != nil)
        }
    }

    private func next(after field: AccountField) {
        switch field {
        case .currentPassword: focus = .newPassword
        case .newPassword: focus = .passwordAgain
        default: save()
        }
    }

    private func save() {
        guard !isOffline else { return }
        focus = nil
        Task { await model.save() }
    }
}

#if DEBUG
    #Preview("Change password") {
        NavigationStack {
            ProfilePreview.passwordEdit(hasPassword: true)
        }
        .environment(ToastCenter())
    }

    #Preview("First password") {
        NavigationStack {
            ProfilePreview.passwordEdit(hasPassword: false)
        }
        .environment(ToastCenter())
    }
#endif
