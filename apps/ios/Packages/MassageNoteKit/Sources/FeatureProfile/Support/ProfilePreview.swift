#if DEBUG
    import Dependencies
    import Foundation
    import MNAPI
    import MNModels
    import MNSession
    import MNSharedUI
    import SwiftUI

    /// Made-up accounts for the `#Preview` blocks; previews never touch the network.
    enum ProfilePreview {
        static let store = StoreSummary(
            id: "7a000000-0000-4000-8000-0000000000a1",
            storeCode: "418203",
            name: "Willow Massage",
            timezone: "America/New_York",
            businessCutoffLocal: "22:00",
            status: "ACTIVE",
        )

        static let otherStore = StoreSummary(
            id: "7a000000-0000-4000-8000-0000000000a2",
            storeCode: "552910",
            name: "Willow Massage Midtown",
            timezone: "America/Chicago",
            businessCutoffLocal: "23:30",
            status: "ACTIVE",
        )

        static let ownerMe = MeResponse(
            id: "7c000000-0000-4000-8000-0000000000a1",
            phoneE164: "+12025550142",
            firstName: "Helen",
            lastName: "Park",
            status: "ACTIVE",
            needsProfile: false,
            hasPassword: true,
            memberships: [
                MembershipSummary(id: "7b-a1", role: .owner, displayName: "Helen", isServiceProvider: false, store: store),
                MembershipSummary(id: "7b-a2", role: .manager, displayName: "Helen P", isServiceProvider: true, store: otherStore),
            ],
        )

        static let employeeMe = MeResponse(
            id: "7c000000-0000-4000-8000-0000000000a2",
            phoneE164: "+12025550143",
            firstName: "Mei",
            lastName: "Lin",
            status: "ACTIVE",
            needsProfile: false,
            hasPassword: false,
            memberships: [MembershipSummary(id: "7b-a3", role: .employee, displayName: "Mei Lin", isServiceProvider: true, store: store)],
        )

        /// The clients the pages call, answering at once with `me`.
        static func dependencies(_ me: MeResponse) -> (inout DependencyValues) -> Void {
            { values in
                values.accountClient.me = { me }
                values.accountClient.updateProfile = { input, _ in ProfileName(firstName: input.firstName, lastName: input.lastName) }
                values.accountClient.updatePassword = { _, _ in UpdatePasswordResponse(hasPassword: true) }
                values.accountClient.signOut = { _ in }
                values.accountClient.revokeAll = { _ in }
                values.accountClient.deleteAccount = { _ in DeleteAccountResponse(deleted: true) }
            }
        }

        static func root(me: MeResponse) -> some View {
            withDependencies(dependencies(me)) {
                let membership = me.memberships[0]
                let context = StoreContext(membership: membership, memberships: me.memberships)
                return ProfileStack(model: ProfileModel(context: context, toasts: ToastCenter()))
                    .environment(context)
                    .environment(ToastCenter())
            }
        }

        static func nameEdit() -> some View {
            withDependencies(dependencies(ownerMe)) {
                NameEditView(model: NameEditModel(firstName: "Helen", lastName: "Park", toasts: ToastCenter()))
            }
        }

        static func passwordEdit(hasPassword: Bool) -> some View {
            withDependencies(dependencies(ownerMe)) {
                PasswordEditView(model: PasswordEditModel(hasPassword: hasPassword, toasts: ToastCenter()))
            }
        }

        static func assistantConsent(isGiven: Bool) -> some View {
            let membership = ownerMe.memberships[0]
            return withDependencies {
                dependencies(ownerMe)(&$0)
                $0.assistantConsent = .inMemory(isGiven ? [membership.id: AssistantConsent.version] : [:])
            } operation: {
                let context = StoreContext(membership: membership, memberships: ownerMe.memberships)
                return NavigationStack {
                    AssistantConsentPage(model: ProfileModel(context: context, toasts: ToastCenter()))
                }
            }
        }

        static func deleteAccount(me: MeResponse) -> some View {
            withDependencies(dependencies(me)) {
                DeleteAccountPage(model: DeleteAccountModel(toasts: ToastCenter()))
            }
        }
    }
#endif
