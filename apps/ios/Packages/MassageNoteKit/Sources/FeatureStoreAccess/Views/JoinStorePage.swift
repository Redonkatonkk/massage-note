import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI

/// The layout every step of the join flow shares, the same column as the sign-in pages (design doc 6, tech spec
/// 9.2–9.3): on the page ground, the brand line (root only), a 24 pt title, the step's panel, an error or notice that
/// belongs to no field, the page's one ink button, secondary actions, then the footer `要开一家新店，请用网页版创建`.
/// As the whole no-store screen (`isRoot`) it adds `隐私政策`, `退出账号` (and `删除账号` when AppFeature supplies the
/// page) at the bottom and the language entry at the top right (tech spec 11.4).
struct JoinStorePage<Content: View, Secondary: View>: View {
    let model: JoinStoreModel
    private let title: String
    private let primaryTitle: String
    private let primaryAction: () async -> Void
    private let content: Content
    private let secondary: Secondary

    init(
        model: JoinStoreModel,
        title: String,
        primaryTitle: String,
        primaryAction: @escaping () async -> Void,
        @ViewBuilder content: () -> Content,
        @ViewBuilder secondary: () -> Secondary,
    ) {
        self.model = model
        self.title = title
        self.primaryTitle = primaryTitle
        self.primaryAction = primaryAction
        self.content = content()
        self.secondary = secondary()
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MNSpace.panel) {
                VStack(alignment: .leading, spacing: 0) {
                    if model.isRoot {
                        PageContext { Text(verbatim: "Massage Note") }
                    }
                    PageHeader(title)
                }
                content
                FormNotice(error: model.errorMessage(for: .form), notice: model.approvalNotice)
                PrimaryButton(primaryTitle) { Task { await primaryAction() } }
                    .disabled(model.isBusy)
                    .requiresNetwork()
                secondary
                Text(tr("要开一家新店，请用网页版创建"))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                if model.isRoot {
                    RootAccountActions(model: model)
                }
            }
            .padding(.horizontal, MNSpace.page)
            .padding(.top, model.isRoot ? 0 : MNSpace.panel)
            .padding(.bottom, MNSpace.page)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(MNColor.ground)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if model.isRoot {
                ToolbarItem(placement: .topBarTrailing) { LanguageButton() }
            }
        }
    }
}

extension JoinStorePage where Secondary == EmptyView {
    init(
        model: JoinStoreModel,
        title: String,
        primaryTitle: String,
        primaryAction: @escaping () async -> Void,
        @ViewBuilder content: () -> Content,
    ) {
        self.init(
            model: model,
            title: title,
            primaryTitle: primaryTitle,
            primaryAction: primaryAction,
            content: content,
            secondary: { EmptyView() },
        )
    }
}

/// An error that belongs to no field (red), or the muted result of `检查审批结果`.
private struct FormNotice: View {
    let error: String?
    let notice: String?

    var body: some View {
        if let error {
            Text(error)
                .font(MNFont.label)
                .foregroundStyle(MNColor.negative)
                .fixedSize(horizontal: false, vertical: true)
        } else if let notice {
            Text(notice)
                .font(MNFont.label)
                .foregroundStyle(MNColor.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Under a rule at the bottom of the no-store screen, what 我的 offers once the account has a store, in the same order:
/// `隐私政策`, `退出账号` (the only way out besides joining), and `删除账号` (red) when AppFeature supplies the page.
private struct RootAccountActions: View {
    let model: JoinStoreModel
    @Environment(\.joinStoreAccountDeletion) private var accountDeletion

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            Hairline()
            PrivacyPolicyLink(site: model.siteURL)
            TextButton(model.running == .signingOut ? tr("正在退出…") : tr("退出账号")) {
                Task { await model.signOut() }
            }
            .padding(.leading, -MNSpace.tight)
            .disabled(model.isBusy)
            if let accountDeletion {
                NavigationLink {
                    accountDeletion.destination()
                } label: {
                    // A link has no destructive role, so the label takes `.textbtn.danger`'s color itself.
                    Text(tr("删除账号"))
                        .foregroundStyle(model.isBusy ? MNColor.muted : MNColor.negative)
                }
                .buttonStyle(.mnText)
                .padding(.leading, -MNSpace.tight)
                .disabled(model.isBusy)
            }
        }
        .padding(.top, MNSpace.item)
    }
}

/// The store a code points to: its name, the largest text on the page because it answers "is this my store?",
/// and its code.
struct StoreIdentity: View {
    let target: StoreAccessTarget

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.tight) {
            Text(verbatim: target.name)
                .font(MNFont.summary)
                .foregroundStyle(MNColor.text)
                .fixedSize(horizontal: false, vertical: true)
            AdaptiveStack(spacing: MNSpace.tight) {
                Text(tr("店铺代码"))
                Text(verbatim: target.storeCode)
                    .fontWeight(.semibold)
                    .foregroundStyle(MNColor.text)
                    .money()
            }
            .font(MNFont.label)
            .foregroundStyle(MNColor.muted)
            .accessibilityElement(children: .combine)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
