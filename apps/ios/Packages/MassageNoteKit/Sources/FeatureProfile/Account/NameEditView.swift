import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The `姓名` page: first and last name, `保存个人资料` (profile-page-client.tsx).
struct NameEditView: View {
    @State private var model: NameEditModel
    @FocusState private var focus: AccountField?
    @Environment(\.isOffline) private var isOffline

    init(model: NameEditModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                Panel {
                    VStack(alignment: .leading, spacing: MNSpace.panel) {
                        FieldGrid {
                            field(tr("名"), .firstName, text: $model.firstName, content: .givenName)
                            field(tr("姓"), .lastName, text: $model.lastName, content: .familyName)
                        }
                        if let message = model.errorMessage(for: .form) {
                            FormNotice(message)
                        }
                    }
                    .padding(MNSpace.panel)
                }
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
        .navigationTitle(tr("姓名"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(model.isSaving)
        .onChange(of: model.firstName) { model.edited(.firstName) }
        .onChange(of: model.lastName) { model.edited(.lastName) }
        .onChange(of: model.error) { _, error in
            if let error { AccessibilityNotification.Announcement(error.message).post() }
        }
    }

    private var buttonTitle: String {
        if model.isSaving { return tr("正在保存…") }
        return model.offersRetry ? tr("重试") : tr("保存个人资料")
    }

    private func field(_ label: String, _ field: AccountField, text: Binding<String>, content: UITextContentType) -> some View {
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
        focus = nil
        Task { await model.save() }
    }
}

/// A form-level message above the button: the unconfirmed-save notice or a refusal no field caused.
struct FormNotice: View {
    let message: String

    init(_ message: String) {
        self.message = message
    }

    var body: some View {
        Text(message)
            .font(MNFont.label)
            .foregroundStyle(MNColor.negative)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.updatesFrequently)
    }
}

#if DEBUG
    #Preview("Name") {
        NavigationStack {
            ProfilePreview.nameEdit()
        }
        .environment(ToastCenter())
    }
#endif
