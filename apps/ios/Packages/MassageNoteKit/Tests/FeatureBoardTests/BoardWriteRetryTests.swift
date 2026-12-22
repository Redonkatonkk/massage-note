@testable import FeatureBoard
import Foundation
import MNModels
import MNStrings
import MNTestSupport
import Testing

/// 重试 of a board write without a confirmed result (tech spec 7.6): the same request with the same key, one after the
/// other with the running write, and never in the way of another toast's button.
@MainActor
struct BoardWriteRetryTests {
    private let rows = SampleData.board.rows

    @Test func `an uncertain write offers retry with the same key`() async throws {
        let harness = try await BoardHarness.started()
        harness.server.failures.setValue([.networkDown])
        await harness.model.rank()
        #expect(harness.toast?.message == tr("网络不稳定，结果未确认"))
        await harness.tapToastAction()
        await harness.model.lastRetry?.value
        let keys = harness.server.keys.value
        #expect(keys.count == 2 && keys[0] == keys[1])
        #expect(harness.server.writes.value == [.rank(RankBoardInput(version: 14)), .rank(RankBoardInput(version: 14))])
        #expect(harness.toast?.message == tr("已生成今日顺序"))
    }

    @Test func `retry tapped while another write runs is sent after it with its own key`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        harness.server.failures.setValue([.networkDown])
        await model.setHidden(rows[1], true)

        // The second hide ends with a toast of its own, which replaces the one 重试 was tapped on.
        let gate = Gate()
        harness.server.writeGate.setValue(gate)
        let hiding = Task { await model.setHidden(rows[0], true) }
        #expect(await harness.eventually { harness.server.writes.value.count == 2 })
        harness.tapToastButton()
        #expect(await harness.eventually { model.writeWaiters.count == 1 })
        #expect(harness.server.writes.value.count == 2)

        await gate.open()
        await hiding.value
        await model.lastRetry?.value
        let keys = harness.server.keys.value
        try #require(keys.count == 3)
        #expect(keys[2] == keys[0] && keys[1] != keys[0])
        #expect(harness.server.writes.value[2] == harness.server.writes.value[0])
        #expect(harness.toast?.message == tr("已隐藏 %@", "Anna Chen"))
        #expect(!model.isWriting && !model.isRetrying)
    }

    @Test func `a write that ends unconfirmed while a retry waits is offered after it`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        harness.server.failures.setValue([.networkDown, .networkDown, .networkDown])
        await model.setHidden(rows[1], true)
        let gate = Gate()
        harness.server.writeGate.setValue(gate)
        let hiding = Task { await model.setHidden(rows[0], true) }
        #expect(await harness.eventually { harness.server.writes.value.count == 2 })
        harness.tapToastButton()
        #expect(await harness.eventually { model.writeWaiters.count == 1 })
        await gate.open()
        await hiding.value
        await model.lastRetry?.value

        // Both are unconfirmed now: one toast sends both again.
        #expect(harness.server.writes.value.count == 3)
        #expect(harness.toast?.message == tr("网络不稳定，结果未确认"))
        await harness.tapToastAction()
        await model.lastRetry?.value
        let keys = harness.server.keys.value
        try #require(keys.count == 5)
        #expect(Set(keys[3...]) == Set(keys[...1]))
        #expect(harness.toast?.undo == nil)
    }

    /// The server takes 撤销 for 15 seconds only and a write may run for 30, so it cannot wait for the retry.
    @Test func `a deleted record can be restored while a retry waits for another write`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        harness.server.failures.setValue([.networkDown])
        await model.setHidden(rows[1], true)
        let gate = Gate()
        harness.server.writeGate.setValue(gate)
        let hiding = Task { await model.setHidden(rows[0], true) }
        #expect(await harness.eventually { harness.server.writes.value.count == 2 })
        harness.tapToastButton()
        #expect(await harness.eventually { model.writeWaiters.count == 1 })

        let record = SampleData.meiRecords[0]
        model.finishEditor(.deleted(record))
        #expect(harness.toast?.message == tr("记工已删除"))
        harness.tapToastButton()
        #expect(await harness.eventually { harness.server.restores.value == [record.id] })
        #expect(harness.server.writes.value.count == 2)

        await gate.open()
        await hiding.value
        await model.lastRetry?.value
        #expect(harness.server.writes.value.count == 3)
        #expect(harness.server.restores.value == [record.id])
    }
}
