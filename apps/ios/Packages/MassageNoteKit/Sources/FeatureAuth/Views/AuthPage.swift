import MNDesignSystem
import MNSharedUI
import MNStrings
import SwiftUI

/// The layout every sign-in page shares (tech spec 9.2): one column on the page ground, a context line (the brand,
/// or `eyebrow`), a 24 pt title, the fields in a white panel with their labels above, an error that belongs to no
/// field, the page's one ink button, then secondary actions. The language entry sits at the top right (tech spec
/// 11.4).
struct AuthPage<Fields: View, Footer: View>: View {
    private let title: String
    private let eyebrow: String?
    private let subtitle: String?
    private let primaryTitle: String
    private let formError: String?
    private let isBusy: Bool
    private let primaryAction: () -> Void
    private let fields: Fields
    private let footer: Footer

    init(
        _ title: String,
        eyebrow: String? = nil,
        subtitle: String? = nil,
        primaryTitle: String,
        formError: String? = nil,
        isBusy: Bool,
        primaryAction: @escaping () -> Void,
        @ViewBuilder fields: () -> Fields,
        @ViewBuilder footer: () -> Footer,
    ) {
        self.title = title
        self.eyebrow = eyebrow
        self.subtitle = subtitle
        self.primaryTitle = primaryTitle
        self.formError = formError
        self.isBusy = isBusy
        self.primaryAction = primaryAction
        self.fields = fields()
        self.footer = footer()
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                VStack(alignment: .leading, spacing: 0) {
                    PageContext {
                        if let eyebrow { Text(eyebrow) } else { Text(verbatim: "Massage Note") }
                    }
                    PageHeader(title, subtitle: subtitle)
                }
                Panel {
                    VStack(alignment: .leading, spacing: MNSpace.panel) { fields }
                        .padding(MNSpace.panel)
                }
                if let formError {
                    Text(formError)
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.negative)
                        .fixedSize(horizontal: false, vertical: true)
                }
                PrimaryButton(primaryTitle, action: primaryAction)
                    .disabled(isBusy)
                    .requiresNetwork()
                footer
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.bottom, MNSpace.page)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(MNColor.ground)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { LanguageButton() }
        }
    }
}

extension AuthPage where Footer == EmptyView {
    init(
        _ title: String,
        eyebrow: String? = nil,
        subtitle: String? = nil,
        primaryTitle: String,
        formError: String? = nil,
        isBusy: Bool,
        primaryAction: @escaping () -> Void,
        @ViewBuilder fields: () -> Fields,
    ) {
        self.init(
            title,
            eyebrow: eyebrow,
            subtitle: subtitle,
            primaryTitle: primaryTitle,
            formError: formError,
            isBusy: isBusy,
            primaryAction: primaryAction,
            fields: fields,
            footer: { EmptyView() },
        )
    }
}

/// The SMS notice the web shows under its sign-in form.
struct SMSNotice: View {
    var body: some View {
        Text(tr("验证码仅用于注册、找回登录或更换设备；运营商可能收取短信费用。"))
            .font(MNFont.label)
            .foregroundStyle(MNColor.muted)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// A plain explanation inside a page's panel (`这个老账号还没有密码…`).
struct AuthNote: View {
    private let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(MNFont.body)
            .foregroundStyle(MNColor.muted)
            .fixedSize(horizontal: false, vertical: true)
    }
}
