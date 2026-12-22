import Dependencies
@testable import FeatureProfile
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNStrings
import MNTestSupport
import Testing

/// `ProfileModel`: `GET /me` when the page opens, the store list, the pushed pages, and the two sign-outs of tech spec
/// 7.5 (`DELETE /auth/session` whose failure is ignored; `DELETE /auth/sessions` after confirmation).
struct ProfileModelTests {
    let spy = ProfileSpy()
    let toasts = ToastCenter()

    func model(memberships: [MembershipSummary] = SampleData.ownerMe.memberships) -> ProfileModel {
        model(context: context(memberships: memberships))
    }

    func model(context: StoreContext) -> ProfileModel {
        let model = withDependencies(spy.install) {
            ProfileModel(context: context, toasts: toasts)
        }
        model.appActions = spy.appActions
        return model
    }

    /// The open store, which is the first of `memberships`.
    func context(memberships: [MembershipSummary]) -> StoreContext {
        withDependencies {
            $0.date = .constant(SampleData.serverTime)
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.uuid = .incrementing
        } operation: {
            StoreContext(membership: memberships[0], memberships: memberships)
        }
    }

    static let midtown = MembershipSummary(
        id: "7b000000-0000-4000-8000-000000000011",
        role: .manager,
        displayName: "Helen P",
        isServiceProvider: true,
        store: StoreSummary(
            id: "7a000000-0000-4000-8000-000000000002",
            storeCode: "552910",
            name: "Willow Massage Midtown",
            timezone: "America/Chicago",
            businessCutoffLocal: "23:30",
            status: "ACTIVE",
        ),
    )

    // MARK: Reading

    @Test func `the account is read once when the page first appears`() async {
        let model = model()
        await model.appear()
        await model.appear()
        #expect(model.account.value == SampleData.ownerMe)
        #expect(spy.meReads.value == 1)
    }

    @Test func `a failed read shows the error and the next appearance reads again`() async {
        spy.meScript.fail(Sample.networkError)
        let model = model()
        await model.appear()
        #expect(model.account.error == Sample.networkError)
        #expect(model.account.value == nil)

        await model.appear()
        #expect(model.account.value == SampleData.ownerMe)
        #expect(spy.meReads.value == 2)
    }

    @Test func `pull to refresh keeps the account while reading and after a failure`() async {
        let model = model()
        await model.load()
        spy.meScript.fail(Sample.networkError)
        await model.load()
        #expect(model.account.error == Sample.networkError)
        #expect(model.account.value == SampleData.ownerMe)
    }

    @Test func `other stores come from the opening memberships until the account is read`() async {
        let context = context(memberships: SampleData.ownerMe.memberships + [Self.midtown])
        let model = model(context: context)
        #expect(model.otherMemberships == [Self.midtown])

        var demoted = Self.midtown
        demoted.role = .employee
        spy.me.withValue { [demoted] in $0.memberships = SampleData.ownerMe.memberships + [demoted] }
        await model.load()
        #expect(model.otherMemberships == [demoted])
        // The board's switcher reads the same list.
        #expect(context.otherMemberships == [demoted])
    }

    @Test func `other stores follow an account AppFeature read, as after a store was deleted`() async {
        let context = context(memberships: SampleData.ownerMe.memberships + [Self.midtown])
        let model = model(context: context)
        spy.me.withValue { [midtown = Self.midtown] in $0.memberships = SampleData.ownerMe.memberships + [midtown] }
        await model.load()

        context.updateMemberships(SampleData.ownerMe.memberships)

        #expect(model.otherMemberships.isEmpty)
    }

    @Test func `tapping another store asks AppFeature to switch`() async {
        let model = model(memberships: SampleData.ownerMe.memberships + [Self.midtown])
        await model.switchStore(to: Self.midtown)
        #expect(spy.switchedStores.value == [Self.midtown.store.id])
        #expect(model.switchingStoreID == nil)
    }

    @Test func `joining suggests the account's first name`() async {
        let model = model()
        #expect(model.joinDisplayName.isEmpty)
        spy.me.withValue { $0.firstName = " Helen " }
        await model.load()
        #expect(model.joinDisplayName == "Helen")
    }

    @Test func `the version shows the app version and the build`() {
        #expect(model().versionText == "1.2.3 (45)")
    }

    @Test func `help and privacy open on the site root`() {
        let model = model()
        #expect(WebPage.help.url(site: model.siteURL).absoluteString == "https://example.test/help")
        #expect(WebPage.privacy.url(site: model.siteURL).absoluteString == "https://example.test/privacy")
        model.open(.help)
        #expect(model.webPage == .help)
    }

    // MARK: Pushed pages

    @Test func `a saved name updates the account and closes the page`() async {
        let model = model()
        await model.load()
        model.open(.name)
        model.nameSaved(ProfileName(firstName: "Helen", lastName: "Kim"))
        #expect(model.account.value?.lastName == "Kim")
        #expect(model.account.value?.needsProfile == false)
        #expect(model.path.isEmpty)
        #expect(toasts.current?.message == tr("个人资料已保存"))
    }

    @Test func `a first password turns the row into change password`() async {
        spy.me.setValue(SampleData.employeeMe)
        let model = model(memberships: SampleData.employeeMe.memberships)
        await model.load()
        model.open(.password)
        model.passwordSaved(UpdatePasswordResponse(hasPassword: true))
        #expect(model.account.value?.hasPassword == true)
        #expect(model.path.isEmpty)
        #expect(toasts.current?.message == tr("密码已更新"))
    }

    // MARK: Sign out of this device

    @Test func `sign out sends DELETE auth session then signs out locally without a notice`() async {
        let model = model()
        await model.signOut()
        #expect(spy.signOutKeys.value == [Sample.key(1)])
        #expect(spy.signOutNotices.value == [nil])
        #expect(model.sessionAction == nil)
    }

    @Test func `sign out ignores a failed DELETE`() async {
        spy.signOutScript.fail(Sample.networkError)
        let model = model()
        await model.signOut()
        #expect(spy.signOutKeys.value.count == 1)
        #expect(spy.signOutNotices.value == [nil])
        #expect(toasts.current == nil)
    }

    @Test func `sign out also ignores a refusal`() async {
        spy.signOutScript.fail(AppError(kind: .unauthorized, code: "AUTH_REQUIRED"))
        let model = model()
        await model.signOut()
        #expect(spy.signOutNotices.value == [nil])
    }

    // MARK: Revoke every session

    @Test func `revoking every session asks first and sends nothing until confirmed`() async {
        let model = model()
        model.requestRevokeAll()
        #expect(model.isRevokeConfirmationPresented)
        #expect(spy.revokeKeys.value.isEmpty)

        await model.revokeAll()
        #expect(spy.revokeKeys.value == [Sample.key(1)])
        #expect(spy.signOutNotices.value == [tr("已退出所有设备")])
        #expect(spy.signOutKeys.value.isEmpty)
    }

    @Test func `an unconfirmed revoke is retried with the same key`() async {
        spy.revokeScript.fail(Sample.networkError)
        let model = model()
        model.requestRevokeAll()
        await model.revokeAll()
        #expect(model.revokeUncertainty == Sample.networkError)
        #expect(spy.signOutNotices.value.isEmpty)

        await model.revokeAll()
        #expect(spy.revokeKeys.value == [Sample.key(1), Sample.key(1)])
        #expect(model.revokeUncertainty == nil)
        #expect(spy.signOutNotices.value == [tr("已退出所有设备")])
    }

    @Test func `a refused revoke keeps this device signed in and the next try gets a new key`() async {
        spy.revokeScript.fail(Sample.forbidden)
        let model = model()
        model.requestRevokeAll()
        await model.revokeAll()
        #expect(spy.signOutNotices.value.isEmpty)
        #expect(toasts.current?.message == Sample.forbidden.displayMessage)
        #expect(model.revokeUncertainty == nil)

        await model.revokeAll()
        #expect(spy.revokeKeys.value == [Sample.key(1), Sample.key(2)])
    }

    @Test func `each confirmation gets its own key`() async {
        let model = model()
        model.requestRevokeAll()
        model.isRevokeConfirmationPresented = false
        model.requestRevokeAll()
        await model.revokeAll()
        #expect(spy.revokeKeys.value == [Sample.key(2)])
    }
}
