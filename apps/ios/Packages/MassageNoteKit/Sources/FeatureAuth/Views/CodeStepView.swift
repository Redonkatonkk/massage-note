import Foundation
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// `输入短信验证码`: the 6-digit code Firebase sent, with `重新发送` after a 60-second countdown (tech spec 7.4).
struct CodeStepView: View {
    @Bindable var model: AuthFlowModel
    @FocusState private var isFocused: Bool

    var body: some View {
        let error = model.errorMessage(for: .code)
        AuthPage(
            tr("输入短信验证码"),
            subtitle: tr("验证码已发送到") + " " + model.phoneDisplay,
            primaryTitle: model.running == .verifyCode ? tr("正在验证…") : tr("确认验证码"),
            formError: model.errorMessage(for: .form),
            isBusy: model.isBusy,
            primaryAction: verify,
        ) {
            if model.needsPasswordSetup {
                AuthNote(tr("这个老账号还没有密码，请先使用验证码验证身份并设置密码。"))
            }
            LabeledField(tr("6 位验证码"), error: error) {
                TextField(tr("6 位验证码"), text: $model.code, prompt: Text(verbatim: ""))
                    .keyboardType(.numberPad)
                    .textContentType(.oneTimeCode)
                    .monospacedDigit()
                    .focused($isFocused)
                    .inputChrome(isFocused: isFocused, isInvalid: error != nil)
                    .disabled(model.isBusy)
            }
        } footer: {
            AdaptiveStack(spacing: MNSpace.item) {
                TextButton(tr("修改号码")) { model.changeNumber() }
                    .frame(maxWidth: .infinity, alignment: .leading)
                ResendButton(model: model)
            }
            .disabled(model.isBusy)
            SMSNotice()
        }
        .onChange(of: model.code) { model.edited(.code) }
        .navigationBarBackButtonHidden(model.isBusy)
        .onAppear { isFocused = true }
    }

    private func verify() {
        Task { await model.verifyCode() }
    }
}

/// `重新发送`, or `%d 秒后可重发` while the countdown runs. The timeline ticks once a second for the 60 seconds after
/// the code was sent and then stops.
private struct ResendButton: View {
    let model: AuthFlowModel

    var body: some View {
        TimelineView(.explicit(model.resendTicks)) { context in
            let seconds = model.resendSeconds(at: context.date)
            TextButton(seconds > 0 ? tr("%d 秒后可重发", seconds) : tr("重新发送")) {
                Task { await model.resendCode() }
            }
            .monospacedDigit()
            .disabled(seconds > 0)
            .requiresNetwork()
        }
    }
}

#Preview("Code, old account") {
    NavigationStack {
        CodeStepView(model: AuthPreview.model([.code], account: AccountStatus(exists: true, hasPassword: false), codeSentAt: Date()))
    }
}
