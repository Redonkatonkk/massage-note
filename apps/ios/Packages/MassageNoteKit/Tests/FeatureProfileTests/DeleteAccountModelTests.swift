import Dependencies
@testable import FeatureProfile
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import MNTestSupport
import Testing

/// `DeleteAccountModel`: the steps of tech spec 9.13 and every way `DELETE /me` can end.
struct DeleteAccountModelTests {
    let spy = ProfileSpy()
    let toasts = ToastCenter()

    static let willow = OwnedStore(id: SampleData.ID.store, name: "Willow Massage")
    static let midtown = OwnedStore(id: "7a000000-0000-4000-8000-000000000002", name: "Willow Massage Midtown")

    func model() -> DeleteAccountModel {
        let model = withDependencies(spy.install) {
            DeleteAccountModel(toasts: toasts)
        }
        model.enter(spy.appActions)
        return model
    }

    /// An employee's flow at step 3 with `DELETE` typed.
    func confirmedModel() async -> DeleteAccountModel {
        spy.me.setValue(SampleData.employeeMe)
        let model = model()
        await model.appear()
        model.confirmation = "DELETE"
        return model
    }

    // MARK: Steps 1–3

    @Test func `the flow waits for the account before anything can be confirmed`() {
        let model = model()
        #expect(model.step == .loading)
        #expect(!model.acceptsConfirmation)
        #expect(!model.canDelete)
    }

    @Test func `an owner starts at step 2 with the stores to hand over`() async {
        let model = model()
        await model.appear()
        #expect(model.step == .ownedStores)
        #expect(model.ownedStores.value == [Self.willow])
        model.confirmation = "DELETE"
        #expect(!model.acceptsConfirmation)
        #expect(!model.canDelete)
    }

    @Test func `managers and employees are not owners`() throws {
        let me = try Fixture.decode(MeResponse.self, "me-multiple-memberships")
        #expect(ProfileRules.ownedStores(in: me) == [Self.willow])
        #expect(ProfileRules.ownedStores(in: SampleData.employeeMe).isEmpty)
    }

    @Test func `an employee goes straight to step 3`() async {
        spy.me.setValue(SampleData.employeeMe)
        let model = model()
        await model.appear()
        #expect(model.step == .confirmation)
        #expect(model.acceptsConfirmation)
    }

    @Test func `only DELETE exactly enables the button`() async {
        let model = await confirmedModel()
        #expect(model.canDelete)
        model.confirmation = " DELETE "
        #expect(model.canDelete)
        model.confirmation = "delete"
        #expect(!model.canDelete)
        model.confirmation = "DELET"
        #expect(!model.canDelete)
        await model.deleteAccount()
        #expect(spy.deleteKeys.value.isEmpty)
    }

    @Test func `a failed read shows the error and Retry reads again`() async {
        spy.meScript.fail(Sample.networkError)
        let model = model()
        await model.appear()
        #expect(model.step == .loading)
        #expect(model.ownedStores.error == Sample.networkError)
        await model.load()
        #expect(model.step == .ownedStores)
    }

    // MARK: Step 2 actions

    @Test func `deleting the last store moves on to step 3`() async {
        let model = model()
        await model.appear()
        model.requestDeletion(of: Self.willow)
        #expect(model.storeToDelete == Self.willow)

        model.storeDeleted(Self.willow)
        #expect(model.storeToDelete == nil)
        #expect(model.step == .confirmation)
        #expect(toasts.current?.message == tr("「%@」已删除", "Willow Massage"))
    }

    @Test func `transferring opens the web store settings and reads the stores again when it closes`() async {
        let model = model()
        await model.appear()
        model.transferOwnership(of: Self.willow)
        #expect(model.webPage == .storeSettings(storeID: Self.willow.id))
        #expect(
            model.webPage?.url(site: model.siteURL).absoluteString
                == "https://example.test/manage?store=\(SampleData.ID.store)&tab=store",
        )

        spy.me.setValue(SampleData.employeeMe)
        await model.webClosed()
        #expect(model.webPage == nil)
        #expect(spy.meReads.value == 2)
        #expect(model.step == .confirmation)
    }

    @Test func `leaving after a store change re-reads the account once`() async {
        let model = model()
        await model.appear()
        await model.leave()
        #expect(spy.reloads.value == 0)

        model.storeDeleted(Self.willow)
        await model.leave()
        await model.leave()
        #expect(spy.reloads.value == 1)
    }

    @Test func `after an unconfirmed store deletion, closing the sheet reads the stores and leaving re-reads the account`() async {
        let model = model()
        await model.appear()
        model.requestDeletion(of: Self.willow)
        model.storeDeletionUnconfirmed()
        // The deletion had gone through; the answer was lost.
        spy.me.setValue(SampleData.employeeMe)

        model.storeToDelete = nil
        await model.storeSheetClosed()
        #expect(spy.meReads.value == 2)
        #expect(model.step == .confirmation)

        await model.storeSheetClosed()
        #expect(spy.meReads.value == 2)
        await model.leave()
        #expect(spy.reloads.value == 1)
    }

    @Test func `closing the sheet reads nothing when no deletion was sent or its result is known`() async {
        let model = model()
        await model.appear()
        model.requestDeletion(of: Self.willow)
        await model.storeSheetClosed()
        #expect(spy.meReads.value == 1)

        model.storeDeletionUnconfirmed()
        model.storeDeleted(Self.willow)
        await model.storeSheetClosed()
        #expect(spy.meReads.value == 1)
    }

    @Test func `the store is held while the flow is on screen, and a re-read put off meanwhile runs on leaving`() async {
        let model = model()
        await model.appear()
        #expect(spy.storeHolds.value == [true])
        await model.leave()
        #expect(spy.storeHolds.value == [true, false])
        #expect(spy.reloads.value == 0)

        model.enter(spy.appActions)
        spy.isReloadPutOff.setValue(true)
        await model.leave()
        #expect(spy.reloads.value == 1)
    }

    // MARK: Steps 4–5

    @Test func `a deletion sends DELETE me and signs out with the notice`() async {
        let model = await confirmedModel()
        await model.deleteAccount()
        #expect(spy.deleteKeys.value == [Sample.key(0)])
        #expect(model.step == .deleted)
        #expect(spy.signOutNotices.value == [tr("账号已删除")])

        await model.leave()
        #expect(spy.reloads.value == 0)
    }

    @Test func `still owning a store goes back to step 2 with the server's list`() async {
        let model = await confirmedModel()
        let error = Sample.ownsStore([
            (Self.willow.id, Self.willow.name, 4),
            (Self.midtown.id, Self.midtown.name, 2),
        ])
        spy.deleteScript.fail(error)
        await model.deleteAccount()
        #expect(model.step == .ownedStores)
        #expect(model.ownedStores.value == [Self.willow, Self.midtown])
        #expect(model.ownershipNotice == error.displayMessage)
        #expect(model.confirmation.isEmpty)
        #expect(spy.signOutNotices.value.isEmpty)
        #expect(spy.meReads.value == 1)

        model.storeDeleted(Self.willow)
        model.storeDeleted(Self.midtown)
        #expect(model.step == .confirmation)
        #expect(model.ownershipNotice == nil)
        model.confirmation = "DELETE"
        await model.deleteAccount()
        #expect(spy.deleteKeys.value == [Sample.key(0), Sample.key(1)])
        #expect(spy.signOutNotices.value == [tr("账号已删除")])
    }

    @Test func `the server's ownership refusal without a list reads the account again`() async {
        let model = await confirmedModel()
        spy.deleteScript.fail(AppError(kind: .conflict, code: "ACCOUNT_OWNS_STORE", message: "你还是店主，请先转移店主或删除店铺"))
        spy.me.setValue(SampleData.ownerMe)
        await model.deleteAccount()
        #expect(spy.meReads.value == 2)
        #expect(model.step == .ownedStores)
        #expect(model.ownedStores.value == [Self.willow])
    }

    @Test func `a changed account asks to try again with a new key`() async {
        let model = await confirmedModel()
        spy.deleteScript.fail(Sample.accountChanged)
        await model.deleteAccount()
        #expect(toasts.current?.message == tr("账号资料已被修改，请重试"))
        #expect(model.step == .confirmation)
        #expect(model.canDelete)

        await model.deleteAccount()
        #expect(spy.deleteKeys.value == [Sample.key(0), Sample.key(1)])
        #expect(spy.signOutNotices.value == [tr("账号已删除")])
    }

    @Test func `another refusal shows the server's reason and keeps the account`() async {
        let model = await confirmedModel()
        spy.deleteScript.fail(Sample.forbidden)
        await model.deleteAccount()
        #expect(toasts.current?.message == Sample.forbidden.displayMessage)
        #expect(model.step == .confirmation)
        #expect(model.uncertainty == nil)
        #expect(spy.signOutNotices.value.isEmpty)
    }

    @Test func `an unconfirmed deletion is retried with the same key`() async {
        let model = await confirmedModel()
        spy.deleteScript.fail(Sample.serverError)
        await model.deleteAccount()
        #expect(model.uncertainty == Sample.serverError)
        #expect(model.step == .confirmation)
        #expect(spy.signOutNotices.value.isEmpty)

        await model.deleteAccount()
        #expect(spy.deleteKeys.value == [Sample.key(0), Sample.key(0)])
        #expect(model.uncertainty == nil)
        #expect(spy.signOutNotices.value == [tr("账号已删除")])
    }

    @Test func `a retry that finds the session gone counts as deleted`() async {
        let model = await confirmedModel()
        spy.deleteScript.fail(Sample.networkError)
        spy.deleteScript.fail(AppError(kind: .unauthorized, code: "AUTH_REQUIRED"))
        await model.deleteAccount()
        await model.deleteAccount()
        #expect(model.step == .deleted)
        #expect(spy.signOutNotices.value == [tr("账号已删除")])
    }

    @Test func `a first attempt refused as signed out is not a deletion`() async {
        let model = await confirmedModel()
        spy.deleteScript.fail(AppError(kind: .unauthorized, code: "AUTH_REQUIRED"))
        await model.deleteAccount()
        #expect(model.step == .confirmation)
        #expect(spy.signOutNotices.value.isEmpty)
    }
}
