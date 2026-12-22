@testable import AppFeature
import Dependencies
import Foundation
import MNCore
import MNModels
import MNSession
import MNStrings
import MNTestSupport
import Testing

/// Choosing, opening and switching stores (tech spec 9.1 step 5, 4.7) and `AppActions.reloadAccount` in the tab bar.
struct AppModelStoreTests {
    let both = Accounts.me([Accounts.willow, Accounts.cedar])

    @Test func `the last store is opened again while the account still belongs to it`() async {
        let harness = AppHarness(me: [.account(both)], lastStoreID: Accounts.cedar.store.id)

        await harness.launchAndOpen()

        #expect(describe(harness.model.phase) == "ready(Cedar Spa)")
        #expect(harness.lastStoreID.value == Accounts.cedar.store.id)
    }

    @Test func `a last store the account left falls back to the first membership and is saved`() async {
        let harness = AppHarness(me: [.account(both)], lastStoreID: "7a000000-0000-4000-8000-0000000000ff")

        await harness.launchAndOpen()

        #expect(describe(harness.model.phase) == "ready(Willow Massage)")
        #expect(harness.lastStoreID.value == Accounts.willow.store.id)
    }

    @Test func `the tab bar waits for the opening reads`() async throws {
        let harness = AppHarness()

        await harness.model.launch()
        let context = try #require(harness.context)
        await harness.model.storeOpening?.value

        #expect(context.status.value != nil)
        #expect(context.details == SampleData.storeDetails)
        #expect(context.takeOpeningBoard()?.revision == 12)
    }

    @Test func `a failed opening read keeps the store and Retry reads again`() async throws {
        let harness = AppHarness()
        harness.openingFails.setValue(true)

        await harness.launchAndOpen()
        let context = try #require(harness.context)
        #expect(context.status.error?.code == AppError.Code.network)

        harness.openingFails.setValue(false)
        await harness.model.retryStoreOpening()

        #expect(context.status.value != nil)
        #expect(harness.context === context)
    }

    @Test func `switching to a known store opens a new context at once and closes the old one`() async throws {
        let harness = AppHarness(me: [.account(both)])
        await harness.launchAndOpen()
        let old = try #require(harness.context)
        let oldChanges = old.changeBus.changes()

        await harness.model.actions.switchStore(Accounts.cedar.store.id)

        #expect(describe(harness.model.phase) == "ready(Cedar Spa)")
        #expect(harness.context !== old)
        #expect(harness.lastStoreID.value == Accounts.cedar.store.id)
        // close() finished the old store's change streams.
        for await _ in oldChanges {}

        // The account is read once behind it; an unchanged membership keeps the store as it opened.
        let opened = harness.context
        await harness.settleAccountCheck()
        #expect(harness.meCalls.value == 2)
        #expect(harness.context === opened)
    }

    @Test func `switching to the open store does nothing`() async throws {
        let harness = AppHarness(me: [.account(both)])
        await harness.launchAndOpen()
        let context = try #require(harness.context)

        await harness.model.switchStore(to: Accounts.willow.store.id)

        #expect(harness.context === context)
    }

    @Test func `switching to a store just joined re-reads the account first`() async {
        let harness = AppHarness(me: [.account(Accounts.me([Accounts.willow])), .account(both)])
        await harness.launchAndOpen()

        await harness.model.switchStore(to: Accounts.cedar.store.id)

        #expect(harness.meCalls.value == 2)
        #expect(describe(harness.model.phase) == "ready(Cedar Spa)")
        #expect(harness.lastStoreID.value == Accounts.cedar.store.id)
    }

    @Test func `joining from the no-store page opens the store`() async {
        let harness = AppHarness(me: [.account(Accounts.me([])), .account(Accounts.me([Accounts.cedar]))])
        await harness.model.launch()

        await harness.model.actions.switchStore(Accounts.cedar.store.id)

        #expect(describe(harness.model.phase) == "ready(Cedar Spa)")
    }

    @Test func `re-reading the account keeps the open store`() async throws {
        let harness = AppHarness(me: [.account(both)])
        await harness.launchAndOpen()
        let context = try #require(harness.context)

        let me = await harness.model.actions.reloadAccount()

        #expect(me == both)
        #expect(harness.context === context)
    }

    @Test func `the open store takes the stores of a re-read account`() async throws {
        let harness = AppHarness(me: [.account(both), .account(Accounts.me([Accounts.willow])), .account(both)])
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        #expect(context.otherMemberships == [Accounts.cedar])

        _ = await harness.model.reloadAccount()
        #expect(harness.context === context)
        #expect(context.otherMemberships.isEmpty)

        _ = await harness.model.reloadAccount()
        #expect(context.otherMemberships == [Accounts.cedar])
    }

    @Test func `switching to a store that is gone says so and keeps the open one`() async throws {
        let harness = AppHarness(me: [.account(both), .account(Accounts.me([Accounts.willow]))])
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        _ = await harness.model.reloadAccount()
        #expect(harness.model.toasts.current == nil)

        await harness.model.actions.switchStore(Accounts.cedar.store.id)

        #expect(harness.context === context)
        #expect(harness.model.toasts.current?.message == tr("你已不是这家店的成员"))
    }

    @Test func `a changed role rebuilds the store`() async throws {
        let demoted = Accounts.willow(as: .employee)
        let harness = AppHarness(me: [.account(Accounts.me([Accounts.willow])), .account(Accounts.me([demoted]))])
        await harness.launchAndOpen()
        let context = try #require(harness.context)

        _ = await harness.model.reloadAccount()

        let rebuilt = try #require(harness.context)
        #expect(rebuilt !== context)
        #expect(rebuilt.role == .employee)
        #expect(rebuilt.canManage == false)
    }

    @Test func `only another membership, role, provider flag or display name rebuilds an open store`() {
        let base = Accounts.willow
        var storeRenamed = base
        storeRenamed.store.name = "Willow Spa"
        var promoted = base
        promoted.role = .manager
        var provider = base
        provider.isServiceProvider.toggle()
        var renamed = base
        renamed.displayName = "Helen W."
        var rejoined = base
        rejoined.id = "7b000000-0000-4000-8000-000000000019"

        #expect(AppModel.needsRebuild(base, storeRenamed) == false)
        #expect(AppModel.needsRebuild(base, promoted))
        #expect(AppModel.needsRebuild(base, provider))
        #expect(AppModel.needsRebuild(base, renamed))
        #expect(AppModel.needsRebuild(base, rejoined))
    }

    @Test func `store switches are ignored on the sign-in page`() async {
        let harness = AppHarness(session: nil)
        await harness.model.launch()

        await harness.model.actions.switchStore(Accounts.willow.store.id)

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.meCalls.value == 0)
        #expect(harness.lastStoreID.value == nil)
    }

    @Test func `a store the account left is replaced by another membership with a notice`() async {
        let harness = AppHarness(me: [.account(both), .account(Accounts.me([Accounts.cedar]))])
        await harness.launchAndOpen()

        _ = await harness.model.reloadAccount()

        #expect(describe(harness.model.phase) == "ready(Cedar Spa)")
        #expect(harness.model.toasts.current?.message == tr("你已不是「%@」的成员", "Willow Massage"))
    }

    @Test func `losing the last store goes to joining a store`() async {
        let harness = AppHarness(me: [.account(SampleData.ownerMe), .account(Accounts.me([]))])
        await harness.launchAndOpen()

        _ = await harness.model.reloadAccount()

        #expect(describe(harness.model.phase) == "noStore")
        #expect(harness.model.toasts.current?.message == tr("你已不是「%@」的成员", "Willow Massage"))
    }

    @Test func `a failed re-read keeps the page and shows the reason`() async throws {
        let network = AppError(kind: .network, code: AppError.Code.network)
        let harness = AppHarness(me: [.account(SampleData.ownerMe), .failure(network)])
        await harness.launchAndOpen()
        let context = try #require(harness.context)

        let me = await harness.model.reloadAccount()

        #expect(me == nil)
        #expect(harness.context === context)
        #expect(harness.model.toasts.current?.message == network.displayMessage)
    }
}
