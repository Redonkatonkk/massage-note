import Dependencies
import Foundation
import MNCore
import MNModels
import MNNetworking
import Testing

/// Service pause, upgrade gate and session expiry reach AppFeature (tech spec 4.8, apps/web/lib/service-pause.ts).
struct NetworkEventsTests {
    static let resumesAt = Harness.now.addingTimeInterval(2 * 3600)
    static let quotaBody = #"""
    {"code":"DATABASE_QUOTA_EXHAUSTED","messageZh":"云端数据库今日免费额度已用完","requestId":"q","resumesAt":"\#(MNJSON.formatDate(resumesAt))"}
    """#

    @Test func `a paused service is reported once and cleared by the next success`() async {
        let paused = LockIsolated(true)
        let harness = Harness { _ in paused.value ? .json(503, Self.quotaBody) : .json(200, #"{"id":"b"}"#) }
        let client = harness.unauthenticated()

        let events = await harness.collectEvents {
            let error = await #expect(throws: AppError.self) { let _: Created = try await client.get("/stores/s1/catalog") }
            #expect(error?.kind == .servicePaused(resumesAt: Self.resumesAt))
            _ = try? await client.get("/stores/s1/catalog") as Created
            #expect(harness.events.servicePause == Self.resumesAt)
            paused.setValue(false)
            _ = try? await client.get("/stores/s1/catalog") as Created
            _ = try? await client.get("/stores/s1/catalog") as Created
        }

        #expect(events == [.servicePaused(resumesAt: Self.resumesAt), .requestSucceeded])
        #expect(harness.events.servicePause == nil)
    }

    @Test func `an outdated app is sent to the upgrade gate`() async {
        let harness = Harness { _ in .json(426, #"{"code":"CLIENT_UPGRADE_REQUIRED","messageZh":"当前 App 版本过旧，请更新后继续使用","requestId":"u"}"#) }

        let events = await harness.collectEvents(marker: .sessionExpired) {
            let error = await #expect(throws: AppError.self) {
                try await harness.unauthenticated().send(.post, "/auth/account-status", body: EmptyBody(), idempotencyKey: nil)
            }
            #expect(error?.kind == .upgradeRequired)
        }

        #expect(events == [.upgradeRequired])
    }

    @Test func `a 401 from the public client is not an expired session`() async {
        let harness = Harness { _ in .json(401, #"{"code":"INVALID_PHONE_OR_PASSWORD","messageZh":"手机号码或密码不正确","requestId":"p"}"#) }

        let events = await harness.collectEvents {
            _ = try? await harness.unauthenticated().send(.post, "/auth/password", body: EmptyBody(), idempotencyKey: nil)
        }

        #expect(events.isEmpty)
    }

    @Test func `every subscriber receives each event`() async {
        let broadcaster = NetworkEvents()
        var first = broadcaster.events().makeAsyncIterator()
        var second = broadcaster.events().makeAsyncIterator()

        broadcaster.publish(.sessionExpired)

        #expect(await first.next() == .sessionExpired)
        #expect(await second.next() == .sessionExpired)
    }

    @Test func `a success with nothing paused and a repeated pause are not sent`() async {
        let broadcaster = NetworkEvents()
        var iterator = broadcaster.events().makeAsyncIterator()

        broadcaster.publish(.requestSucceeded)
        broadcaster.publish(.servicePaused(resumesAt: Self.resumesAt))
        broadcaster.publish(.servicePaused(resumesAt: Self.resumesAt))
        broadcaster.publish(.servicePaused(resumesAt: Self.resumesAt.addingTimeInterval(60)))
        broadcaster.publish(.upgradeRequired)

        #expect(await iterator.next() == .servicePaused(resumesAt: Self.resumesAt))
        #expect(await iterator.next() == .servicePaused(resumesAt: Self.resumesAt.addingTimeInterval(60)))
        #expect(await iterator.next() == .upgradeRequired)
    }
}
