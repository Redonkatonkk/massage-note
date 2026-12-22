import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// `加入已有店铺`, step 1: the six-digit code (the web's `codeField`). An unknown code shows under the field.
struct StoreCodeStep: View {
    @Bindable var model: JoinStoreModel
    @FocusState private var isFocused: Bool

    var body: some View {
        let error = model.errorMessage(for: .code)
        JoinStorePage(
            model: model,
            title: tr("加入已有店铺"),
            primaryTitle: model.running == .resolving ? tr("正在处理…") : tr("查找店铺"),
            primaryAction: { await model.findStore() },
        ) {
            Panel {
                LabeledField(tr("6 位店铺代码"), hint: tr("请输入该店店主或经理提供的代码。"), error: error) {
                    TextField(tr("6 位店铺代码"), text: $model.code, prompt: Text(verbatim: ""))
                        .keyboardType(.numberPad)
                        .monospacedDigit()
                        .focused($isFocused)
                        .inputChrome(isFocused: isFocused, isInvalid: error != nil)
                        .disabled(model.isBusy)
                }
                .padding(MNSpace.panel)
            }
        }
        .onChange(of: model.code) { model.codeEdited() }
        .onAppear { isFocused = true }
    }
}

/// Step 2: the store the code points to, to check before joining, and the display name the owner or manager will
/// see (`店内显示名称`, prefilled with the account's first name).
struct ConfirmStoreStep: View {
    @Bindable var model: JoinStoreModel
    let target: StoreAccessTarget
    @Environment(\.isOffline) private var isOffline
    @FocusState private var isFocused: Bool

    var body: some View {
        let error = model.errorMessage(for: .displayName)
        JoinStorePage(
            model: model,
            title: tr("加入已有店铺"),
            primaryTitle: primaryTitle,
            primaryAction: { await model.submitJoin() },
        ) {
            Panel {
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    AdaptiveStack(alignment: .top, spacing: MNSpace.item) {
                        StoreIdentity(target: target)
                        TextButton(tr("更换店铺代码")) { model.changeCode() }
                            .disabled(model.isBusy)
                    }
                    Hairline()
                    LabeledField(
                        tr("店内显示名称"),
                        hint: tr("系统用账号资料中的「名」匹配已有员工档案。需要审批时，店主或经理会看到你填写的店内显示名称。"),
                        error: error,
                    ) {
                        TextField(tr("店内显示名称"), text: $model.displayName, prompt: Text(verbatim: ""))
                            .textContentType(.givenName)
                            .textInputAutocapitalization(.words)
                            .autocorrectionDisabled()
                            .submitLabel(.done)
                            .focused($isFocused)
                            .onSubmit {
                                guard !isOffline else { return }
                                Task { await model.submitJoin() }
                            }
                            .inputChrome(isFocused: isFocused, isInvalid: error != nil)
                            .disabled(model.isBusy)
                    }
                }
                .padding(MNSpace.panel)
            }
        }
        .onChange(of: model.displayName) { model.displayNameEdited() }
    }

    private var primaryTitle: String {
        if model.running == .joining { return tr("正在处理…") }
        return model.offersRetry ? tr("重试") : tr("确认并提交加入申请")
    }
}

/// Step 3 when an owner or manager must approve: `等待店主或经理审批` and `检查审批结果`, which re-reads the account
/// once per tap (never on a timer).
struct WaitingApprovalStep: View {
    let model: JoinStoreModel
    let target: StoreAccessTarget

    var body: some View {
        JoinStorePage(
            model: model,
            title: tr("加入申请已提交"),
            primaryTitle: model.running == .checking ? tr("正在检查…") : tr("检查审批结果"),
            primaryAction: { await model.checkApproval() },
        ) {
            Panel {
                VStack(alignment: .leading, spacing: MNSpace.item) {
                    StatusPill(tr("等待店主或经理审批"), tone: .pending)
                    StoreIdentity(target: target)
                    Text(tr("店主或经理批准后，可检查审批结果来更新店铺列表。"))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(MNSpace.panel)
            }
        } secondary: {
            TextButton(tr("更换店铺代码")) { model.changeCode() }
                .disabled(model.isBusy)
        }
    }
}

/// The account belongs to the store. AppFeature normally replaces the page before this shows; it stays only when
/// opening the store failed, and `进入店铺` tries again.
struct JoinedStoreStep: View {
    let model: JoinStoreModel
    let target: StoreAccessTarget

    var body: some View {
        JoinStorePage(
            model: model,
            title: tr("已加入店铺"),
            primaryTitle: model.running == .entering ? tr("正在处理…") : tr("进入店铺"),
            primaryAction: { await model.enterStore() },
        ) {
            Panel {
                VStack(alignment: .leading, spacing: MNSpace.item) {
                    StatusPill(tr("已加入"), tone: .positive)
                    StoreIdentity(target: target)
                }
                .padding(MNSpace.panel)
            }
        }
    }
}
