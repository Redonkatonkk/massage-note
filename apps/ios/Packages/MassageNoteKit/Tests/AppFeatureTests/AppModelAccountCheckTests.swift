@testable import AppFeature
import Foundation
import MNCore
import MNModels
import MNNetworking
import MNRealtime
import MNSession
import MNStrings
import MNTestSupport
import Testing

/// The quiet re-read of the account behind the open pages (`AppModel+AccountCheck.swift`): after a resync on returning
/// to the foreground or the network, for a refused store read, and after a switch to a known store.
struct AppModelAccountCheckTests {
    let network = AppError(kind: .network, code: AppError.Code.network)
    let willow = Accounts.me([Accounts.willow])
    let demoted = Accounts.me([Accounts.willow(as: .employee)])

    /// Opens the store with the app in the foreground, then sends it to the background and back.
    private func returnedToForeground(me: [MeAnswer]) async -> AppHarness {
        let harness = AppHarness(me: me)
        harness.model.sceneDidChange(isActive: true)
        await harness.launchAndOpen()
        harness.model.sceneDidChange(isActive: false)
        harness.model.sceneDidChange(isActive: true)
        await harness.settleRealtime()
        return harness
    }

    // MARK: Returning to the foreground

    @Test func `a role changed in the background is followed after the resync`() async throws {
        let harness = AppHarness(me: [.account(willow), .account(demoted)])
        let run = Task { await harness.model.run() }
        defer { run.cancel() }
        harness.model.sceneDidChange(isActive: true)
        #expect(await eventually { harness.context?.status.value != nil })
        let manager = try #require(harness.context)
        harness.model.sceneDidChange(isActive: false)
        harness.model.sceneDidChange(isActive: true)

        harness.realtime.send(.full)

        #expect(await eventually { harness.context?.role == .employee })
        #expect(harness.context !== manager)
        #expect(harness.meCalls.value == 2)
        #expect(harness.model.toasts.current == nil)
    }

    @Test func `an unchanged return to the foreground reads no account`() async {
        let harness = await returnedToForeground(me: [.account(willow)])

        // `store.synced`: the channel sends no change. Later changes are the server's to explain (`session.ended`).
        #expect(harness.model.accountCheck == nil)
        #expect(harness.meCalls.value == 1)
    }

    @Test func `one resync after a return reads the account, later ones do not`() async throws {
        let harness = await returnedToForeground(me: [.account(willow)])
        let context = try #require(harness.context)

        harness.model.channelDidResync()
        await harness.settleAccountCheck()
        #expect(harness.meCalls.value == 2)
        #expect(harness.context === context)

        // The 30-second reads without a socket.
        harness.model.channelDidResync()
        #expect(harness.model.accountCheck == nil)
        #expect(harness.meCalls.value == 2)
    }

    @Test func `a resync of a store just opened in the foreground reads no account`() async {
        let harness = AppHarness()
        harness.model.sceneDidChange(isActive: true)
        await harness.launchAndOpen()

        harness.model.channelDidResync()

        #expect(harness.model.accountCheck == nil)
        #expect(harness.meCalls.value == 1)
    }

    @Test func `a returned network checks the account as the foreground does`() async {
        let harness = AppHarness(me: [.account(willow), .account(demoted)])
        harness.model.sceneDidChange(isActive: true)
        await harness.launchAndOpen()
        harness.model.networkDidChange(isOnline: false)
        harness.model.networkDidChange(isOnline: true)

        harness.model.channelDidResync()
        await harness.settleAccountCheck()

        #expect(harness.context?.role == .employee)
    }

    @Test func `a failed check shows nothing and the next resync asks again`() async throws {
        let harness = await returnedToForeground(me: [.account(willow), .failure(network), .account(demoted)])
        let context = try #require(harness.context)

        harness.model.channelDidResync()
        await harness.settleAccountCheck()
        #expect(harness.context === context)
        #expect(harness.model.toasts.current == nil)

        harness.model.channelDidResync()
        await harness.settleAccountCheck()
        #expect(harness.meCalls.value == 3)
        #expect(harness.context?.role == .employee)
    }

    /// `session.ended` told of a changed role, but the read it asked for got no answer.
    @Test func `after a failed re-read the next resync asks again`() async {
        let promoted = Accounts.me([Accounts.willow(as: .manager)])
        let harness = AppHarness(me: [.account(demoted), .failure(network), .account(promoted)])
        harness.model.sceneDidChange(isActive: true)
        await harness.launchAndOpen()

        await harness.model.handle(RealtimeEvent.sessionEnded)
        #expect(harness.context?.role == .employee)

        harness.model.channelDidResync()
        await harness.settleAccountCheck()
        #expect(harness.context?.role == .manager)
        #expect(harness.meCalls.value == 3)
    }

    @Test func `a lost session found by the check signs out`() async {
        let harness = await returnedToForeground(me: [
            .account(willow), .failure(AppError(kind: .unauthorized, code: "SESSION_REQUIRED")),
        ])

        harness.model.channelDidResync()
        await harness.settleAccountCheck()

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.model.toasts.current?.message == tr("登录已过期，请重新登录"))
    }

    // MARK: Refused store reads

    @Test func `a refused store read follows a changed role`() async throws {
        let harness = AppHarness(me: [.account(willow), .account(demoted)])
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        harness.membersRefused.setValue(true)

        await #expect(throws: AppError.self) { try await context.refreshStoreData() }
        await harness.settleAccountCheck()
        await harness.model.storeOpening?.value

        let rebuilt = try #require(harness.context)
        #expect(rebuilt !== context)
        #expect(rebuilt.role == .employee)
        #expect(rebuilt.status.value != nil)
        #expect(harness.meCalls.value == 2)
    }

    @Test func `a store that keeps refusing reads the account once`() async throws {
        let harness = AppHarness(me: [.account(willow)])
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        harness.membersRefused.setValue(true)

        for _ in 0 ..< 4 {
            try? await context.refreshStoreData()
            await harness.settleAccountCheck()
        }

        #expect(harness.context === context)
        #expect(harness.meCalls.value == 2)
        #expect(harness.model.toasts.current == nil)
    }

    @Test func `the opening screen's Retry asks once more for a store that still refuses`() async throws {
        let harness = AppHarness(me: [.account(willow), .account(willow), .account(demoted)])
        harness.membersRefused.setValue(true)
        await harness.launchAndOpen()
        await harness.settleAccountCheck()
        let context = try #require(harness.context)
        #expect(context.status.error?.kind == .forbidden)
        #expect(harness.meCalls.value == 2)

        await harness.model.retryStoreOpening()
        await harness.settleAccountCheck()
        await harness.model.storeOpening?.value

        #expect(harness.meCalls.value == 3)
        #expect(harness.context?.role == .employee)
        #expect(harness.context?.status.value != nil)
    }

    @Test func `an account refused itself is not asked again by every refused read`() async throws {
        let harness = AppHarness(me: [.account(willow), .failure(AppError(kind: .forbidden, code: "ACCOUNT_DISABLED"))])
        await harness.launchAndOpen()
        let context = try #require(harness.context)
        harness.membersRefused.setValue(true)

        for _ in 0 ..< 3 {
            try? await context.refreshStoreData()
            await harness.settleAccountCheck()
        }

        #expect(harness.context === context)
        #expect(harness.meCalls.value == 2)
    }

    @Test func `a late refusal of the store that was left asks nothing`() async throws {
        let harness = AppHarness(me: [.account(Accounts.me([Accounts.willow, Accounts.cedar]))])
        await harness.launchAndOpen()
        let old = try #require(harness.context)
        await harness.model.switchStore(to: Accounts.cedar.store.id)
        await harness.settleAccountCheck()
        let calls = harness.meCalls.value

        harness.model.accessWasRefused(in: old)

        #expect(harness.model.accountCheck == nil)
        #expect(harness.meCalls.value == calls)
    }

    // MARK: Held stores and stale answers

    @Test func `while a page holds the store, a check waits for that page's re-read`() async throws {
        let harness = await returnedToForeground(me: [.account(willow), .account(Accounts.me([]))])
        let context = try #require(harness.context)
        let actions = harness.model.actions
        _ = actions.holdStore(true)

        harness.model.channelDidResync()
        #expect(harness.model.accountCheck == nil)
        #expect(harness.meCalls.value == 1)

        #expect(actions.holdStore(false))
        #expect(harness.context === context)
    }

    @Test func `an answer that arrives after a page took hold of the store is put off too`() async throws {
        let harness = await returnedToForeground(me: [.account(willow), .account(Accounts.me([]))])
        let context = try #require(harness.context)
        let actions = harness.model.actions

        harness.model.channelDidResync()
        _ = actions.holdStore(true)
        await harness.settleAccountCheck()

        #expect(harness.context === context)
        #expect(actions.holdStore(false))
    }

    @Test func `an answer of the session that ended changes nothing`() async {
        let harness = await returnedToForeground(me: [.account(willow), .account(demoted)])

        harness.model.channelDidResync()
        let check = harness.model.accountCheck
        await harness.model.actions.signOut(nil)
        await check?.value

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.model.accountCheck == nil)
    }

    @Test func `a sign-out lets go of a store its page held`() async {
        let harness = AppHarness(me: [.account(willow), .account(willow), .account(Accounts.me([]))])
        await harness.launchAndOpen()
        _ = harness.model.actions.holdStore(true)
        await harness.model.actions.signOut(nil)

        harness.session.setValue(AppHarness.validSession)
        _ = await harness.model.actions.reloadAccount()
        await harness.model.handle(RealtimeEvent.sessionEnded)

        #expect(describe(harness.model.phase) == "noStore")
    }

    /// The account deletion flow asks for a re-read while the sign-out takes its page down.
    @Test func `a page that asks after the sign-out does not cover the sign-in page`() async {
        let harness = AppHarness(me: [.account(willow), .account(willow)])
        await harness.launchAndOpen()
        await harness.model.handle(NetworkEvent.sessionExpired)

        #expect(await harness.model.actions.reloadAccount() == nil)

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.meCalls.value == 1)
        #expect(harness.localSignOuts.value == 1)
    }

    @Test func `a page that asks while the sign-out still runs changes nothing`() async {
        let harness = AppHarness(me: [.account(willow), .account(willow)])
        await harness.launchAndOpen()
        harness.model.isEndingSession = true
        harness.model.phase = .signedOut

        #expect(await harness.model.actions.reloadAccount() == nil)

        #expect(describe(harness.model.phase) == "signedOut")
        #expect(harness.meCalls.value == 1)
    }

    // MARK: Store switches

    @Test func `a role changed in the other store is followed after the switch`() async throws {
        let harness = AppHarness(me: [
            .account(Accounts.me([Accounts.willow, Accounts.cedar])),
            .account(Accounts.me([Accounts.willow, Accounts.cedar(as: .employee)])),
        ])
        await harness.launchAndOpen()

        await harness.model.switchStore(to: Accounts.cedar.store.id)
        let opened = try #require(harness.context)
        #expect(opened.role == .manager)
        await harness.settleAccountCheck()

        let rebuilt = try #require(harness.context)
        #expect(rebuilt.storeID == Accounts.cedar.store.id)
        #expect(rebuilt !== opened)
        #expect(rebuilt.role == .employee)
        #expect(harness.meCalls.value == 2)
    }

    @Test func `a store that is gone gives way to the one before it, with a notice`() async {
        let third = MembershipSummary(
            id: "7b000000-0000-4000-8000-000000000012",
            role: .employee,
            displayName: "Helen",
            isServiceProvider: true,
            store: {
                var store = Accounts.cedar.store
                store.id = "7a000000-0000-4000-8000-000000000003"
                store.name = "Maple Massage"
                return store
            }(),
        )
        let harness = AppHarness(
            me: [.account(Accounts.me([Accounts.willow, Accounts.cedar, third])), .account(Accounts.me([Accounts.willow, third]))],
            lastStoreID: third.store.id,
        )
        await harness.launchAndOpen()

        await harness.model.switchStore(to: Accounts.cedar.store.id)
        await harness.settleAccountCheck()

        #expect(describe(harness.model.phase) == "ready(Maple Massage)")
        #expect(harness.model.toasts.current?.message == tr("你已不是「%@」的成员", "Cedar Spa"))
    }
}
