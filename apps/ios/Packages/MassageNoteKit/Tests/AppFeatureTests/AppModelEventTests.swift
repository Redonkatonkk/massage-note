@testable import AppFeature
import Dependencies
import Foundation
import MNCore
import MNModels
import MNNetworking
import MNRealtime
import MNStrings
import MNTestSupport
import Testing

/// App-wide events (tech spec 4.8, 7.3, 8.2, 8.3) and sign-out (7.5).
struct AppModelEventTests {
    let resumesAt = SampleData.serverTime.addingTimeInterval(3 * 3600)

    @Test func `a lost session signs out, stops realtime and shows why`() async throws {
        let harness = AppHarness()
        await harness.launchAndOpen()
        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()
        let context = try #require(harness.context)
        let changes = context.changeBus.changes()

        await harness.model.handle(NetworkEvent.sessionExpired)

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.localSignOuts.value == 1)
        #expect(harness.realtime.stops.value == 1)
        #expect(harness.model.toasts.current?.message == tr("登录已过期，请重新登录"))
        for await _ in changes {}
    }

    @Test func `a lost session on the sign-in page changes nothing`() async {
        let harness = AppHarness(session: nil)
        await harness.model.launch()

        await harness.model.handle(NetworkEvent.sessionExpired)

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.localSignOuts.value == 0)
        #expect(harness.model.toasts.current == nil)
    }

    @Test func `signing out leaves the store, clears the session, then shows the notice`() async {
        let harness = AppHarness()
        await harness.launchAndOpen()
        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()

        await harness.model.actions.signOut("已退出本设备")

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.realtime.stops.value == 1)
        #expect(harness.localSignOuts.value == 1)
        #expect(harness.session.value == nil)
        #expect(harness.model.toasts.current?.message == "已退出本设备")
    }

    @Test func `a 426 from any request switches to the upgrade gate and stays there`() async {
        let harness = AppHarness()
        await harness.launchAndOpen()

        await harness.model.handle(NetworkEvent.upgradeRequired)
        #expect(describe(harness.model.phase) == "upgradeRequired")

        await harness.model.handle(NetworkEvent.sessionExpired)
        _ = await harness.model.reloadAccount()
        #expect(describe(harness.model.phase) == "upgradeRequired")
        #expect(harness.localSignOuts.value == 0)
        #expect(harness.meCalls.value == 1)
    }

    @Test func `the paused banner shows until a request succeeds`() async {
        let harness = AppHarness()

        await harness.model.handle(NetworkEvent.servicePaused(resumesAt: resumesAt))
        #expect(harness.model.servicePause == resumesAt)

        await harness.model.handle(NetworkEvent.requestSucceeded)
        #expect(harness.model.servicePause == nil)
    }

    @Test func `a pause reported before the root subscribed still shows, and a success clears it`() async {
        let harness = AppHarness(session: nil)
        harness.networkEvents.publish(.servicePaused(resumesAt: resumesAt))
        let run = Task { await harness.model.run() }
        defer { run.cancel() }

        #expect(await eventually { describe(harness.model.phase) == "signedOut" })
        #expect(harness.model.servicePause == resumesAt)

        harness.networkEvents.publish(.requestSucceeded)
        #expect(await eventually { harness.model.servicePause == nil })
    }

    @Test func `the paused banner goes when the resume time passes`() async {
        let harness = AppHarness(session: nil, clock: NoWaitClock())
        let run = Task { await harness.model.run() }
        defer { run.cancel() }
        #expect(await eventually { describe(harness.model.phase) == "signedOut" })

        harness.networkEvents.publish(.servicePaused(resumesAt: resumesAt))

        // Only the model's expiry task clears the broadcaster's pause, and it starts when the banner is shown; the
        // banner then goes when the model hears the success that task published.
        #expect(await eventually {
            harness.networkEvents.servicePause == nil && harness.model.servicePause == nil
        })
    }

    @Test func `realtime connects while active and online, with the opening revision`() async {
        let harness = AppHarness()
        await harness.launchAndOpen()
        #expect(harness.realtime.starts.value.isEmpty)

        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()
        #expect(harness.realtime.starts.value == [RealtimeSpy.Start(storeID: SampleData.ID.store, revision: 12)])

        harness.model.sceneDidChange(isActive: false)
        await harness.settleRealtime()
        #expect(harness.realtime.stops.value == 1)

        harness.model.networkDidChange(isOnline: false)
        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()
        #expect(harness.realtime.starts.value.count == 1)

        harness.model.networkDidChange(isOnline: true)
        await harness.settleRealtime()
        #expect(harness.realtime.starts.value.count == 2)
    }

    @Test func `a store switch moves the channel to the new store`() async {
        let harness = AppHarness(me: [.account(Accounts.me([Accounts.willow, Accounts.cedar]))])
        await harness.launchAndOpen()
        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()

        await harness.model.switchStore(to: Accounts.cedar.store.id)
        await harness.model.storeOpening?.value
        await harness.settleRealtime()

        #expect(harness.realtime.starts.value.map(\.storeID) == [Accounts.willow.store.id, Accounts.cedar.store.id])
        #expect(harness.realtime.stops.value == 0)
    }

    @Test func `a realtime session end re-reads the account and leaves a store the account lost`() async {
        let harness = AppHarness(me: [.account(SampleData.ownerMe), .account(Accounts.me([]))])
        await harness.launchAndOpen()
        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()

        await harness.model.handle(RealtimeEvent.sessionEnded)
        await harness.settleRealtime()

        #expect(harness.meCalls.value == 2)
        #expect(describe(harness.model.phase) == "noStore")
        #expect(harness.realtime.stops.value == 1)
    }

    @Test func `a refused realtime upgrade keeps a store that is still a membership without restarting it`() async throws {
        let harness = AppHarness()
        await harness.launchAndOpen()
        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()
        let context = try #require(harness.context)

        await harness.model.handle(RealtimeEvent.accessForbidden)
        await harness.settleRealtime()

        #expect(harness.meCalls.value == 2)
        #expect(harness.context === context)
        #expect(harness.realtime.starts.value.count == 1)
    }

    @Test func `while a page holds the store, a realtime session end waits for that page's re-read`() async throws {
        let harness = AppHarness(me: [.account(SampleData.ownerMe), .account(Accounts.me([]))])
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        let actions = harness.model.actions
        #expect(!actions.holdStore(true))

        await harness.model.handle(RealtimeEvent.sessionEnded)
        #expect(harness.meCalls.value == 1)
        #expect(harness.context === context)

        #expect(actions.holdStore(false))
        _ = await actions.reloadAccount()
        #expect(describe(harness.model.phase) == "noStore")

        // Nothing is left over for the next hold.
        #expect(!actions.holdStore(true))
        #expect(!actions.holdStore(false))
    }

    /// A web login made in Safari (`去网页转移店主`) is a 14-day web cookie that `DELETE /auth/session` does not end; it
    /// must not outlive a sign-out on a shared phone.
    @Test func `every way out clears Safari's web login after the local sign-out`() async {
        let signedOut = AppHarness()
        await signedOut.launchAndOpen()
        await signedOut.model.actions.signOut(nil)
        #expect(signedOut.websiteDataClears.value == [1])

        let expired = AppHarness()
        await expired.launchAndOpen()
        await expired.model.handle(NetworkEvent.sessionExpired)
        #expect(expired.websiteDataClears.value == [1])

        let withoutStore = AppHarness(me: [.account(Accounts.me([]))])
        await withoutStore.model.launch()
        await withoutStore.model.actions.signOut(nil)
        #expect(withoutStore.websiteDataClears.value == [1])
    }

    @Test func `a realtime session end with a lost session signs out`() async {
        let harness = AppHarness(me: [.account(SampleData.ownerMe), .failure(AppError(kind: .unauthorized, code: "SESSION_REQUIRED"))])
        await harness.launchAndOpen()

        await harness.model.handle(RealtimeEvent.sessionEnded)

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.localSignOuts.value == 1)
    }

    @Test func `a 426 on the realtime upgrade switches to the upgrade gate`() async {
        let harness = AppHarness()
        await harness.launchAndOpen()

        await harness.model.handle(RealtimeEvent.upgradeRequired)

        #expect(describe(harness.model.phase) == "upgradeRequired")
    }

    @Test func `a refused realtime channel without an open store re-reads nothing`() async {
        let harness = AppHarness(me: [.account(Accounts.me([]))])
        await harness.model.launch()

        await harness.model.handle(RealtimeEvent.accessForbidden)

        #expect(harness.meCalls.value == 1)
        #expect(describe(harness.model.phase) == "noStore")
    }

    @Test func `the realtime status is published for the pages`() async {
        let harness = AppHarness(session: nil)
        let run = Task { await harness.model.run() }
        defer { run.cancel() }

        #expect(await eventually { harness.model.realtimeStatus == .synced })
    }

    @Test func `reachability controls offline state and undo before a store opens`() {
        let model = AppHarness(session: nil).model
        #expect(model.currentContext == nil)

        model.networkDidChange(isOnline: false)
        model.realtimeStatusDidChange(.synced)
        #expect(model.realtimeStatus == .offline)
        #expect(!model.toasts.allowsUndo)

        model.realtimeStatusDidChange(.offline)
        model.networkDidChange(isOnline: true)
        #expect(model.realtimeStatus == .connecting)
        #expect(model.toasts.allowsUndo)

        model.realtimeStatusDidChange(.degraded)
        #expect(model.realtimeStatus == .degraded)
    }
}

/// The upgrade gate's App Store link (Info.plist `MNAppStoreURL`).
struct AppStoreLinkTests {
    @Test func `only App Store links become a button`() {
        #expect(AppStoreLink.url(from: "https://apps.apple.com/app/id1234567890")?.host() == "apps.apple.com")
        #expect(AppStoreLink.url(from: " itms-apps://itunes.apple.com/app/id1234567890 ") != nil)
        #expect(AppStoreLink.url(from: nil) == nil)
        #expect(AppStoreLink.url(from: "") == nil)
        #expect(AppStoreLink.url(from: "$(MN_APP_STORE_URL)") == nil)
        #expect(AppStoreLink.url(from: "http://apps.apple.com/app/id1") == nil)
        #expect(AppStoreLink.url(from: "https://example.com/app/id1") == nil)
        #expect(AppStoreLink.url(from: "itms-apps://other.example/app/id1") == nil)
    }
}
