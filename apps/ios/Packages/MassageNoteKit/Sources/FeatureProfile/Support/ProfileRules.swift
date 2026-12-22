import Foundation
import MNCore
import MNModels
import MNSharedUI
import MNStrings

/// The client-side checks and wording of the 我的 page (tech spec 9.13), ported from
/// apps/web/app/profile/profile-page-client.tsx and profile-stores.tsx. The server checks everything again.
enum ProfileRules {
    /// Longest first or last name after trimming (`personNameSchema`, packages/contracts/src/user.ts).
    static let nameMaxLength = 50
    /// Longest store deletion reason (`deleteStoreSchema`, packages/contracts/src/store.ts).
    static let reasonMaxLength = 500
    /// The word `DELETE /me` requires (`deleteAccountSchema`, packages/contracts/src/user.ts).
    static let deleteConfirmation = "DELETE"

    /// The web's `roleText` (`profile-stores.tsx`). A role the App does not know is a plain member.
    static func roleName(_ role: StoreRole) -> String {
        switch role {
        case .owner: tr("店主")
        case .manager: tr("经理")
        case .employee: tr("员工")
        case .unknown: tr("成员")
        }
    }

    /// `Helen Park`: the account name the web shows above the phone number (`accountName`).
    static func accountName(firstName: String?, lastName: String?) -> String {
        [firstName, lastName]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// A name as sent: surrounding spaces removed (`z.string().trim()`).
    static func trimmedName(_ name: String) -> String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// A name field keeps at most 50 UTF-16 units as typed (the web's `maxLength={50}`).
    static func cappedName(_ text: String) -> String {
        text.limited(toUTF16: nameMaxLength)
    }

    /// The reason field keeps at most 500 UTF-16 units as typed.
    static func cappedReason(_ text: String) -> String {
        text.limited(toUTF16: reasonMaxLength)
    }

    /// 8 to 72 characters, counted in UTF-16 units like the web and the Worker (`password.length`).
    static func isValidPassword(_ password: String) -> Bool {
        (8 ... 72).contains(password.utf16.count)
    }

    /// The store name typed to confirm a deletion must be the store's name exactly (the web's `exact: store.name`),
    /// apart from spaces around it.
    static func confirmsStoreName(_ typed: String, storeName: String) -> Bool {
        typed.trimmingCharacters(in: .whitespacesAndNewlines) == storeName
    }

    /// `DELETE` exactly, apart from spaces around it; lowercase does not count (`z.literal("DELETE")`).
    static func confirmsAccountDeletion(_ typed: String) -> Bool {
        typed.trimmingCharacters(in: .whitespacesAndNewlines) == deleteConfirmation
    }

    /// The stores an account must transfer or delete before `DELETE /me` (tech spec 9.13 step 2).
    static func ownedStores(in me: MeResponse) -> [OwnedStore] {
        me.memberships.filter { $0.role == .owner }.map { OwnedStore(id: $0.store.id, name: $0.store.name) }
    }
}

/// A store the account still owns (tech spec 9.13 step 2): from `me.memberships`, or from the
/// `latestResource` of 409 `ACCOUNT_OWNS_STORE`.
struct OwnedStore: Identifiable, Hashable, Sendable {
    var id: String
    var name: String
}

/// Server codes the 我的 page reacts to.
enum ProfileErrorCode {
    /// 409 from `DELETE /me`: the account still owns stores (`latestResource` is `AccountOwnedStores`).
    static let accountOwnsStore = "ACCOUNT_OWNS_STORE"
    /// 409 from `DELETE /me`: the account changed while it was being deleted.
    static let accountChanged = "ACCOUNT_CHANGED"
    /// 401 from `PATCH /me/password`: the current password is wrong (mapped to `.validation`).
    static let invalidCurrentPassword = "INVALID_CURRENT_PASSWORD"
}

/// A page of the web version opened in `SFSafariViewController` (tech spec 9.13, 14.2).
enum WebPage: Identifiable, Hashable, Sendable {
    /// `使用帮助`: `/help`.
    case help
    /// `隐私政策`: `/privacy`.
    case privacy
    /// `去网页转移店主`: the web's store settings for one store, where ownership is transferred
    /// (`/manage?store=<id>&tab=store`, apps/web/app/manage/manage-loader.ts).
    case storeSettings(storeID: String)

    var id: Self { self }

    /// The page on the site root (`APIEnvironment.siteURL`).
    func url(site: URL) -> URL {
        switch self {
        case .help:
            site.appending(path: "help")
        case .privacy:
            PrivacyPolicyLink.url(site: site)
        case let .storeSettings(storeID):
            site.appending(path: "manage").appending(queryItems: [
                URLQueryItem(name: "store", value: storeID),
                URLQueryItem(name: "tab", value: "store"),
            ])
        }
    }
}
