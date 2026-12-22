import Dependencies
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The "fill in your name" page for `me.needsProfile` (tech spec 9.1 step 3). After `PATCH /me/profile` succeeds it
/// calls `appActions.reloadAccount()`.
public struct CompleteProfileView: View {
    @State private var model: CompleteProfileModel
    @Environment(\.appActions) private var appActions
    @Environment(\.isOffline) private var isOffline
    @FocusState private var focus: AuthField?

    public init(me: MeResponse) {
        _model = State(initialValue: CompleteProfileModel(me: me))
    }

    public var body: some View {
        NavigationStack {
            AuthPage(
                tr("先填写你的姓名"),
                eyebrow: tr("首次使用"),
                subtitle: tr("姓名用于创建店铺、加入申请和审计记录。店内显示名之后可单独修改。"),
                primaryTitle: primaryTitle,
                formError: model.errorMessage(for: .form),
                isBusy: model.isSaving,
                primaryAction: save,
            ) {
                nameField(tr("名"), .firstName, text: $model.firstName, content: .givenName)
                nameField(tr("姓"), .lastName, text: $model.lastName, content: .familyName)
            }
            .disabled(model.isSaving)
        }
        .onAppear { model.appActions = appActions }
        .onChange(of: model.firstName) { model.edited(.firstName) }
        .onChange(of: model.lastName) { model.edited(.lastName) }
        .onChange(of: model.error) { _, error in
            if let error { AccessibilityNotification.Announcement(error.message).post() }
        }
    }

    private var primaryTitle: String {
        if model.isSaving { return tr("正在保存…") }
        return model.offersRetry ? tr("重试") : tr("保存并继续")
    }

    private func nameField(_ label: String, _ field: AuthField, text: Binding<String>, content: UITextContentType) -> some View {
        let error = model.errorMessage(for: field)
        return LabeledField(label, error: error) {
            TextField(label, text: text, prompt: Text(verbatim: ""))
                .textContentType(content)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .submitLabel(field == .firstName ? .next : .done)
                .focused($focus, equals: field)
                .onSubmit {
                    if field == .firstName { focus = .lastName } else { save() }
                }
                .inputChrome(isFocused: focus == field, isInvalid: error != nil)
        }
    }

    private func save() {
        guard !isOffline else { return }
        Task { await model.save() }
    }
}

#Preview("Complete profile") {
    withDependencies(AuthPreview.dependencies) {
        CompleteProfileView(me: AuthPreview.me)
    }
}
