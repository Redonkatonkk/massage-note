import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// `删除这家店` (tech spec 9.13 step 2): the store name typed to confirm and a reason, as the web's store settings ask
/// (`deleteStore` in apps/web/app/manage/manage-page-client.tsx).
struct DeleteStoreSheet: View {
    @State private var model: DeleteStoreModel
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focus: DeleteStoreModel.Field?

    init(model: DeleteStoreModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    Text(tr("删除店铺后，所有成员立即无法进入这家店。记工和账目不会被物理删除。"))
                        .font(MNFont.body)
                        .foregroundStyle(MNColor.text)
                        .fixedSize(horizontal: false, vertical: true)
                    Panel {
                        VStack(alignment: .leading, spacing: MNSpace.panel) {
                            LabeledField(
                                tr("店铺名称"),
                                hint: tr("请输入店铺名称“%@”确认删除", model.store.name),
                                error: model.errorMessage(for: .name),
                            ) {
                                TextField(tr("店铺名称"), text: $model.typedName, prompt: Text(verbatim: ""))
                                    .autocorrectionDisabled()
                                    .textInputAutocapitalization(.never)
                                    .submitLabel(.next)
                                    .focused($focus, equals: .name)
                                    .onSubmit { focus = .reason }
                                    .inputChrome(isFocused: focus == .name, isInvalid: model.errorMessage(for: .name) != nil)
                            }
                            LabeledField(tr("删除原因"), error: model.errorMessage(for: .reason)) {
                                TextField(tr("删除原因"), text: $model.reason, prompt: Text(verbatim: ""), axis: .vertical)
                                    .lineLimit(1 ... 4)
                                    .focused($focus, equals: .reason)
                                    .inputChrome(isFocused: focus == .reason, isInvalid: model.errorMessage(for: .reason) != nil)
                            }
                            if model.offersRetry {
                                FormNotice(tr("网络不稳定，结果未确认"))
                            }
                        }
                        .padding(MNSpace.panel)
                    }
                }
                .padding(MNSpace.page)
            }
            .background(MNColor.ground)
            .scrollDismissesKeyboard(.interactively)
            .disabled(model.isDeleting)
            .bottomActionBar {
                Button(buttonTitle, role: .destructive) {
                    focus = nil
                    Task { await model.delete() }
                }
                .buttonStyle(.mnPrimary)
                .disabled(!model.canDelete)
                .requiresNetwork()
            }
            .navigationTitle(tr("删除这家店"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("取消")) { dismiss() }
                        .disabled(model.isDeleting)
                }
            }
        }
        .offlineNotice()
        // An unconfirmed deletion is retried or given up with a button, not lost to a stray swipe.
        .interactiveDismissDisabled(model.isDeleting || model.offersRetry)
        .onChange(of: model.typedName) { model.edited() }
        .onChange(of: model.reason) { model.edited() }
        .onAppear { focus = .name }
    }

    private var buttonTitle: String {
        if model.isDeleting { return tr("正在删除…") }
        return model.offersRetry ? tr("重试") : tr("删除店铺")
    }
}
