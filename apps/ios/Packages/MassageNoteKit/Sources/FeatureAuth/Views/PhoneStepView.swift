import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// `手机号登录`: `+1` and the ten digits in one field (`USPhone`), then `登录` asks whether the number has an
/// account. `隐私政策` stands here because this is where the app first asks for personal data. Debug builds add the
/// local test login below.
struct PhoneStepView: View {
    @Bindable var model: AuthFlowModel
    @FocusState private var isFocused: Bool

    var body: some View {
        let error = model.errorMessage(for: .phone)
        AuthPage(
            tr("手机号登录"),
            primaryTitle: model.running == .continueWithPhone ? tr("正在登录…") : tr("登录"),
            formError: model.errorMessage(for: .form),
            isBusy: model.isBusy,
            primaryAction: { Task { await model.continueWithPhone() } },
        ) {
            LabeledField(tr("美国手机号码"), error: error) {
                HStack(spacing: MNSpace.label) {
                    Text(verbatim: "+1")
                        .foregroundStyle(MNColor.muted)
                        .accessibilityHidden(true)
                        .onTapGesture { isFocused = true }
                    TextField(
                        tr("美国手机号码"),
                        text: $model.phoneText,
                        prompt: Text(verbatim: "(470) 123-4567").foregroundStyle(MNColor.faint),
                    )
                    .keyboardType(.numberPad)
                    .textContentType(.telephoneNumber)
                    .focused($isFocused)
                }
                .monospacedDigit()
                .inputChrome(isFocused: isFocused, isInvalid: error != nil)
                .disabled(model.isBusy)
            }
        } footer: {
            SMSNotice()
            PrivacyPolicyLink(site: model.siteURL)
            if model.showsDevelopmentSignIn {
                DevelopmentSignInPanel(isBusy: model.isBusy, isRunning: model.running == .developmentSignIn) {
                    Task { await model.developmentSignIn() }
                }
            }
        }
        .onChange(of: model.phoneText) { model.edited(.phone) }
        .onAppear { isFocused = true }
    }
}

/// `本地测试登录` (tech spec 7.4): Debug builds with `MNDevAuthEnabled` only. Signs in with the typed number through
/// `POST /auth/app-dev-session`, without Firebase or SMS. Marked as a development tool so it is never mistaken for
/// the real sign-in.
struct DevelopmentSignInPanel: View {
    let isBusy: Bool
    let isRunning: Bool
    let action: () -> Void

    var body: some View {
        Panel(tr("本地测试登录")) {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                Text(tr("不会发送短信，只用于这台电脑上的功能验证。"))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                SecondaryButton(isRunning ? tr("正在登录…") : tr("使用此号码直接进入"), fullWidth: true, action: action)
                    .disabled(isBusy)
                    .requiresNetwork()
            }
            .padding([.horizontal, .bottom], MNSpace.panel)
        } accessory: {
            StatusPill(tr("本地开发模式"), tone: .pending)
        }
    }
}

#Preview("Phone") {
    NavigationStack {
        PhoneStepView(model: AuthPreview.model())
    }
}
