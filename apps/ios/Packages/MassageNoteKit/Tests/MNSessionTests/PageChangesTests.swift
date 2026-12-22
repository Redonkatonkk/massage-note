import MNCore
import MNRealtime
import MNSession
import MNTestSupport
import Testing

/// `PageChanges`: a page reads at once while on screen, once on return after a change it missed, and never for nothing.
@MainActor
struct PageChangesTests {
    private final class Reads {
        var total = 0
        var lastFailed = false
        var happened: Bool { total > 0 }
    }

    private let bus = StoreChangeBus()
    private let reads = Reads()
    private let relevant = StoreChange.entity(type: "work_record", businessDate: SampleData.businessDate, revision: 1)
    private let other = StoreChange.entity(type: "store_membership", businessDate: nil, revision: 1)

    private func changes() -> PageChanges {
        PageChanges(bus: bus) { isBoardRelated([$0]) }
    }

    private func show(_ changes: PageChanges) async -> Task<Void, Never> {
        let task = Task { [reads] in
            await changes.observe(needsRead: { reads.lastFailed }) { [weak reads] in reads?.total += 1 }
        }
        await settle()
        return task
    }

    private func hide(_ task: Task<Void, Never>) async {
        task.cancel()
        await task.value
    }

    private func settle() async {
        for _ in 0 ..< 50 {
            await Task.yield()
        }
    }

    @Test func `the first appearance only listens; relevant changes on screen read at once`() async {
        let page = changes()
        let shown = await show(page)
        #expect(!reads.happened)
        bus.publish(relevant)
        await settle()
        #expect(reads.total == 1)
        await hide(shown)
    }

    @Test func `a change missed while covered reads once on return, and none reads nothing`() async {
        let page = changes()
        await hide(show(page))
        await hide(show(page))
        #expect(!reads.happened)

        bus.publish(relevant)
        bus.publish(relevant)
        await settle()
        #expect(!reads.happened)
        await hide(show(page))
        #expect(reads.total == 1)
        await hide(show(page))
        #expect(reads.total == 1)
    }

    @Test func `the page's own reason reads on return, never on the first appearance`() async {
        let page = changes()
        reads.lastFailed = true
        await hide(show(page))
        #expect(!reads.happened)
        await hide(show(page))
        #expect(reads.total == 1)
    }

    @Test func `irrelevant changes are ignored on screen and off`() async {
        let page = PageChanges(bus: bus) { $0 == .full }
        let shown = await show(page)
        bus.publish(other)
        await settle()
        await hide(shown)
        bus.publish(other)
        await settle()
        await hide(show(page))
        #expect(!reads.happened)
    }
}
