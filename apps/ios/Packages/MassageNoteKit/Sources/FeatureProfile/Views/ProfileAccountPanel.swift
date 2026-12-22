import MNCore
import MNDesignSystem
import MNModels
import MNStrings
import SwiftUI

/// `个人账号` (profile-page-client.tsx): the account name and phone number, then `姓名` and `修改密码` /
/// `首次设置密码`, each on its own page.
struct ProfileAccountPanel: View {
    let me: MeResponse
    let open: (ProfileRoute) -> Void

    var body: some View {
        Panel(tr("个人账号"), separated: true) {
            VStack(alignment: .leading, spacing: MNSpace.tight) {
                if !accountName.isEmpty {
                    Text(accountName)
                        .font(MNFont.panelTitle)
                        .foregroundStyle(MNColor.text)
                }
                Text(verbatim: "+1 \(USPhone.display(me.phoneE164))")
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
            }
            .padding(MNSpace.panel)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            row(tr("姓名"), value: accountName.isEmpty ? tr("未设置") : accountName, route: .name)
            row(
                me.hasPassword ? tr("修改密码") : tr("首次设置密码"),
                value: me.hasPassword ? tr("已设置") : tr("未设置"),
                route: .password,
            )
        }
    }

    private var accountName: String {
        ProfileRules.accountName(firstName: me.firstName, lastName: me.lastName)
    }

    private func row(_ title: String, value: String, route: ProfileRoute) -> some View {
        Button {
            open(route)
        } label: {
            ListRow(title) {
                HStack(spacing: MNSpace.tight) {
                    Text(value)
                        .font(MNFont.body)
                        .foregroundStyle(MNColor.muted)
                        .multilineTextAlignment(.trailing)
                    Chevron(.right).foregroundStyle(MNColor.muted)
                }
            }
        }
        .buttonStyle(.mnRow)
    }
}
