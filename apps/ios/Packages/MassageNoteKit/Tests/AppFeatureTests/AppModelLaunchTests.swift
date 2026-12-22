@testable import AppFeature
import Dependencies
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// Launch and the account phases (tech spec 9.1 steps 1–4, 4.7).
struct AppModelLaunchTests {
    @Test func `without a stored session the app goes to sign-in and reads no account`() async {
        let harness = AppHarness(session: nil)

        await harness.model.launch()

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.meCalls.value == 0)
    }

    @Test func `the first launch after an install forgets the session the keychain kept`() async {
        let harness = AppHarness(firstLaunch: true)

        await harness.model.launch()

        #expect(harness.localSignOuts.value == 1)
        #expect(harness.firstLaunch.value == false)
        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.meCalls.value == 0)
    }

    @Test func `later launches keep the session`() async {
        let harness = AppHarness()

        await harness.launchAndOpen()

        #expect(harness.localSignOuts.value == 0)
        #expect(describe(harness.model.phase) == "ready(Willow Massage)")
    }

    @Test func `a 401 from GET me clears the session and goes to sign-in`() async {
        let harness = AppHarness(me: [.failure(AppError(kind: .unauthorized, code: "SESSION_REQUIRED"))])

        await harness.model.launch()

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.localSignOuts.value == 1)
        #expect(harness.session.value == nil)
        #expect(harness.model.toasts.current?.message == tr("登录已过期，请重新登录"))
    }

    @Test func `another GET me failure shows the failed page and Retry reads again`() async {
        let network = AppError(kind: .network, code: AppError.Code.network)
        let harness = AppHarness(me: [.failure(network), .account(SampleData.ownerMe)])

        await harness.model.launch()
        #expect(describe(harness.model.phase) == "failed(NETWORK_UNAVAILABLE)")
        #expect(harness.localSignOuts.value == 0)

        await harness.model.retryAccount()
        #expect(describe(harness.model.phase) == "ready(Willow Massage)")
        #expect(harness.meCalls.value == 2)
    }

    @Test func `an account the server refuses can be signed out from the failed page`() async {
        let harness = AppHarness(me: [.failure(AppError(kind: .forbidden, code: "ACCOUNT_DISABLED"))])
        await harness.model.launch()
        #expect(describe(harness.model.phase) == "failed(ACCOUNT_DISABLED)")

        // The harness refuses the DELETE too; that is ignored, as in every sign-out.
        await harness.model.signOutFailedAccount()

        #expect(harness.signOutKeys.value.count == 1)
        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.session.value == nil)
        #expect(harness.localSignOuts.value == 1)
        #expect(harness.websiteDataClears.value == [1])
        #expect(harness.model.toasts.current == nil)
    }

    @Test func `a 426 from GET me shows the upgrade gate`() async {
        let harness = AppHarness(me: [.failure(AppError(kind: .upgradeRequired, code: "CLIENT_UPGRADE_REQUIRED"))])

        await harness.model.launch()

        #expect(describe(harness.model.phase) == "upgradeRequired")
        #expect(harness.localSignOuts.value == 0)
    }

    @Test func `an account without a name goes to the profile page`() async {
        let harness = AppHarness(me: [.account(Accounts.me([Accounts.willow], needsProfile: true))])

        await harness.model.launch()

        #expect(describe(harness.model.phase) == "needsProfile")
    }

    @Test func `an account without stores goes to joining a store`() async {
        let harness = AppHarness(me: [.account(Accounts.me([]))])

        await harness.model.launch()

        guard case let .noStore(me) = harness.model.phase else {
            Issue.record("expected noStore, got \(describe(harness.model.phase))")
            return
        }
        #expect(me.firstName == "Helen")
    }

    @Test func `filling in the name re-reads the account and opens the store`() async {
        let harness = AppHarness(me: [
            .account(Accounts.me([Accounts.willow], needsProfile: true)),
            .account(Accounts.me([Accounts.willow])),
        ])
        await harness.model.launch()

        let me = await harness.model.actions.reloadAccount()

        #expect(me?.needsProfile == false)
        #expect(describe(harness.model.phase) == "ready(Willow Massage)")
    }

    @Test func `a sign-in re-reads the account behind the loading screen`() async {
        let harness = AppHarness(session: nil)
        await harness.model.launch()
        harness.session.setValue(AppHarness.validSession)

        let me = await harness.model.actions.reloadAccount()

        #expect(me == SampleData.ownerMe)
        #expect(describe(harness.model.phase) == "ready(Willow Massage)")
    }
}
