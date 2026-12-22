import MNDesignSystem
import MNStrings
import SwiftUI

/// `语言`, `使用帮助`, `隐私政策`, `AI 助手数据共享` and the app version (tech spec 9.13, 11.4, 14.2).
struct ProfileSettingsPanel: View {
    let model: ProfileModel
    let openLanguageSettings: () -> Void

    var body: some View {
        Panel(separated: true) {
            Button(action: openLanguageSettings) {
                ListRow(tr("语言")) {
                    trailing(model.languageName, systemImage: "arrow.up.forward")
                }
            }
            .buttonStyle(.mnRow)
            .accessibilityHint(Text(tr("在系统设置中切换 App 语言")))
            Button {
                model.open(.help)
            } label: {
                ListRow(tr("使用帮助")) { trailing(nil, systemImage: "safari") }
            }
            .buttonStyle(.mnRow)
            Button {
                model.open(.privacy)
            } label: {
                ListRow(tr("隐私政策")) { trailing(nil, systemImage: "safari") }
            }
            .buttonStyle(.mnRow)
            Button {
                model.open(.assistantConsent)
            } label: {
                ListRow(tr("AI 助手数据共享")) {
                    HStack(spacing: MNSpace.tight) {
                        Text(model.assistantConsentText)
                            .font(MNFont.body)
                            .foregroundStyle(MNColor.muted)
                        Chevron(.right).foregroundStyle(MNColor.muted)
                    }
                }
            }
            .buttonStyle(.mnRow)
            ListRow(tr("版本"), value: model.versionText, isMuted: true)
        }
    }

    private func trailing(_ value: String?, systemImage: String) -> some View {
        HStack(spacing: MNSpace.label) {
            if let value {
                Text(value).font(MNFont.body).foregroundStyle(MNColor.muted)
            }
            Image(systemName: systemImage)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .accessibilityHidden(true)
        }
    }
}

/// `退出本设备` and `撤销全部会话` (tech spec 7.5).
struct ProfileSessionsPanel: View {
    let model: ProfileModel

    var body: some View {
        Panel(separated: true) {
            Button {
                Task { await model.signOut() }
            } label: {
                ListRow(model.sessionAction == .signingOut ? tr("正在退出…") : tr("退出本设备")) {
                    progress(for: .signingOut)
                }
            }
            .buttonStyle(.mnRow)
            Button {
                model.requestRevokeAll()
            } label: {
                ListRow(
                    model.sessionAction == .revokingAll ? tr("正在撤销…") : tr("撤销全部会话"),
                    subtitle: tr("所有设备上的登录都会失效，包括这台设备。"),
                ) {
                    progress(for: .revokingAll)
                }
            }
            .buttonStyle(.mnRow)
        }
        .disabled(model.sessionAction != nil)
    }

    @ViewBuilder
    private func progress(for action: ProfileModel.SessionAction) -> some View {
        if model.sessionAction == action { ProgressView() }
    }
}

/// `删除账号`: its own last section, a red text button (tech spec 9.13).
struct ProfileDeletePanel: View {
    let open: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            Panel {
                Button(tr("删除账号"), role: .destructive, action: open)
                    .buttonStyle(.mnText)
                    .padding(.horizontal, MNSpace.item)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Text(tr("删除登录身份和个人信息，店里的记工和账目会保留。"))
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .padding(.horizontal, MNSpace.panel)
        }
    }
}
