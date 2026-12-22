import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNTestSupport
import Testing

/// The confirm cards of `AssistantModel` (tech spec 9.12 预览确认卡): request bodies with the locale and
/// `confirmName`, the history read after both actions, the `.full` announcement, expiry, and uncertain retries.
struct AssistantModelPreviewTests {
    let server = FakeAssistantServer()

    private func loadedModel(
        _ preview: AssistantPreview,
        appActions: AppActions = .noop,
    ) async -> AssistantModel {
        server.opening(turns: [AssistantTest.turn(1, text: "删除", answer: "请确认", outcome: .preview, preview: preview)])
        let model = AssistantTest.model(appActions: appActions) { server.install(into: &$0) }
        await model.load()
        return model
    }

    private func history(with preview: AssistantPreview) -> AssistantHistory {
        AssistantHistory(turns: [AssistantTest.turn(1, text: "删除", answer: "已执行", outcome: .confirmed, preview: preview)])
    }

    /// Ported from store-ai-chat.test.tsx: always reads the history again after a confirm.
    @Test(arguments: [true, false])
    func `confirming sends confirm with the locale, reads the history again and makes the other tabs read again`(chinese: Bool) async {
        let preview = AssistantTest.storePreview()
        let model = await loadedModel(preview)
        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .success(history(with: AssistantTest.storePreview(status: .consumed))))

        let changes = await AssistantTest.changes(of: model) {
            if chinese {
                await inChineseAsync { await model.confirm(previewID: preview.previewId) }
            } else {
                await inEnglishAsync { await model.confirm(previewID: preview.previewId) }
            }
        }

        let resolution = server.resolutions.value
        #expect(resolution.map(\.previewID) == [preview.previewId])
        #expect(resolution.first?.confirm == StoreChatConfirmInput(confirmName: nil, locale: chinese ? .zhCN : .enUS))
        #expect(resolution.first?.cancelLocale == nil)
        #expect(server.historyReads.value.count == 2)
        #expect(changes == [.full])
        #expect(model.preview(preview.previewId)?.status == .consumed)
        #expect(model.phase(of: model.preview(preview.previewId) ?? preview) == .saved)
        #expect(model.activity == nil)
    }

    @Test func `a confirmed action drops the calendar's cached months; a cancelled one keeps them`() async throws {
        let preview = AssistantTest.storePreview()
        server.opening(turns: [AssistantTest.turn(1, text: "删除", answer: "请确认", outcome: .preview, preview: preview)])
        let model = AssistantTest.model {
            server.install(into: &$0)
            $0.boardClient.openWorkDates = { _, _, _ in OpenWorkDatesResponse() }
        }
        await model.load()
        let (calendar, storeID) = (model.context.calendar, model.storeID)
        _ = try await calendar.load(storeID: storeID, month: SampleData.businessDate)

        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .success(history(with: preview)))
        await model.cancel(previewID: preview.previewId)
        #expect(calendar.peek(storeID: storeID, month: SampleData.businessDate) != nil)

        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .success(history(with: AssistantTest.storePreview(status: .consumed))))
        await model.confirm(previewID: preview.previewId)
        #expect(calendar.peek(storeID: storeID, month: SampleData.businessDate) == nil)
    }

    @Test func `cancelling sends the locale in the query and reads the history again, without announcing a change`() async {
        let preview = AssistantTest.storePreview()
        let model = await loadedModel(preview)
        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .success(history(with: AssistantTest.storePreview(status: .cancelled))))

        let changes = await AssistantTest.changes(of: model) {
            await inEnglishAsync { await model.cancel(previewID: preview.previewId) }
        }

        #expect(server.resolutions.value.first?.cancelLocale == .enUS)
        #expect(server.resolutions.value.first?.confirm == nil)
        #expect(server.historyReads.value.count == 2)
        #expect(changes.isEmpty)
        #expect(model.phase(of: model.preview(preview.previewId) ?? preview) == .cancelled)
    }

    @Test func `a preview that asks for the store name is confirmed only with exactly that name, which is sent trimmed`() async {
        let preview = AssistantTest.storePreview(operation: "store_update", confirmName: "Willow Massage")
        let model = await loadedModel(preview)
        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .success(history(with: AssistantTest.storePreview(status: .consumed))))

        model.confirmNames[preview.previewId] = "Willow"
        #expect(!model.confirmNameMatches(preview))
        await model.confirm(previewID: preview.previewId)
        #expect(server.resolutions.value.isEmpty)

        model.confirmNames[preview.previewId] = " Willow Massage "
        #expect(model.confirmNameMatches(preview))
        await inChineseAsync { await model.confirm(previewID: preview.previewId) }
        #expect(server.resolutions.value.first?.confirm == StoreChatConfirmInput(confirmName: "Willow Massage", locale: .zhCN))
    }

    @Test func `deleting the store reads the account again, so the App leaves it, without reading the history`() async {
        let reloads = LockIsolated(0)
        let switched = LockIsolated<[String]>([])
        let actions = AppActions(
            reloadAccount: {
                reloads.withValue { $0 += 1 }
                return SampleData.ownerMe
            },
            switchStore: { storeID in switched.withValue { $0.append(storeID) } },
            signOut: { _ in },
        )
        let preview = AssistantTest.storePreview(operation: "store_delete", confirmName: "Willow Massage")
        let model = await loadedModel(preview, appActions: actions)
        server.resolve(.success(()))
        model.confirmNames[preview.previewId] = "Willow Massage"

        await model.confirm(previewID: preview.previewId)

        #expect(server.resolutions.value.first?.confirm?.confirmName == "Willow Massage")
        #expect(server.historyReads.value.count == 1)
        #expect(reloads.value == 1)
        #expect(switched.value.isEmpty)
    }

    @Test func `a refused store deletion shows why and stays, without reading the history or the account`() async {
        let reloads = LockIsolated(0)
        let actions = AppActions(
            reloadAccount: {
                reloads.withValue { $0 += 1 }
                return nil
            },
            switchStore: { _ in },
            signOut: { _ in },
        )
        let preview = AssistantTest.storePreview(operation: "store_delete", confirmName: "Willow Massage")
        let model = await loadedModel(preview, appActions: actions)
        server.resolve(.failure(AppError(kind: .forbidden, code: "FORBIDDEN", message: "只有店主可以删除店铺")))
        model.confirmNames[preview.previewId] = "Willow Massage"

        await inChineseAsync { await model.confirm(previewID: preview.previewId) }

        #expect(model.toasts.current?.message == "只有店主可以删除店铺")
        #expect(server.historyReads.value.count == 1)
        #expect(reloads.value == 0)
    }

    @Test func `an expired or resolved card cannot be confirmed or cancelled`() async {
        let expired = AssistantTest.storePreview(expiresAt: AssistantTest.now.addingTimeInterval(-1))
        let model = await loadedModel(expired)

        #expect(model.phase(of: expired) == .expired)
        #expect(!model.canResolve(expired))
        await model.confirm(previewID: expired.previewId)
        await model.cancel(previewID: expired.previewId)
        #expect(server.resolutions.value.isEmpty)

        #expect(PreviewPhase(AssistantTest.storePreview(status: .confirmed), now: AssistantTest.now) == .executing)
        #expect(PreviewPhase(AssistantTest.storePreview(status: .consumed), now: AssistantTest.now) == .saved)
        #expect(PreviewPhase(AssistantTest.storePreview(status: .cancelled), now: AssistantTest.now) == .cancelled)
        #expect(PreviewPhase(AssistantTest.storePreview(status: .expired), now: AssistantTest.now) == .expired)
        #expect(PreviewPhase(AssistantTest.storePreview(status: .unknown), now: AssistantTest.now) == .other("UNKNOWN"))
        #expect(PreviewPhase(AssistantTest.storePreview(), now: AssistantTest.now).isActionable)
    }

    @Test func `cards wait while another turn is processing`() async {
        let preview = AssistantTest.storePreview()
        server.opening(turns: [
            AssistantTest.turn(1, outcome: .preview, preview: preview),
            AssistantTest.turn(2, answer: nil, outcome: .processing),
        ])
        let model = AssistantTest.model { server.install(into: &$0) }
        await model.load()

        #expect(!model.canResolve(preview))
        await model.confirm(previewID: preview.previewId)
        #expect(server.resolutions.value.isEmpty)
    }

    @Test func `a confirm whose result is unknown is offered again with the same key`() async {
        let preview = AssistantTest.storePreview()
        let model = await loadedModel(preview)
        server.resolve(.failure(AssistantTest.networkError), .success(()))

        let changes = await AssistantTest.changes(of: model) {
            await model.confirm(previewID: preview.previewId)
            #expect(model.uncertainResolution(of: preview.previewId) == .confirm)
            #expect(model.toasts.current == nil)
            server.history(AssistantTest.conversationID, .success(history(with: AssistantTest.storePreview(status: .consumed))))
            await model.retryResolution(previewID: preview.previewId)
        }

        let keys = server.resolutions.value.map(\.key)
        #expect(keys.count == 2)
        #expect(keys[0] == keys[1])
        #expect(model.uncertainResolution(of: preview.previewId) == nil)
        #expect(changes == [.full])
    }

    @Test func `an unknown confirm that the history shows carried out is announced`() async {
        let preview = AssistantTest.storePreview()
        let model = await loadedModel(preview)
        server.resolve(.failure(AssistantTest.networkError))
        server.history(AssistantTest.conversationID, .success(history(with: AssistantTest.storePreview(status: .consumed))))

        let changes = await AssistantTest.changes(of: model) {
            await model.confirm(previewID: preview.previewId)
        }

        #expect(changes == [.full])
        #expect(model.uncertainResolution(of: preview.previewId) == nil)
    }

    @Test func `a refused confirm shows the reason and the next attempt takes a new key`() async {
        let preview = AssistantTest.storePreview()
        let model = await loadedModel(preview)
        server.resolve(.failure(AppError(kind: .conflict, code: "AI_PREVIEW_CHANGED", message: "数据已变化，请重新生成")), .success(()))

        let changes = await AssistantTest.changes(of: model) {
            await inChineseAsync { await model.confirm(previewID: preview.previewId) }
        }
        #expect(model.toasts.current?.message == "数据已变化，请重新生成")
        #expect(server.historyReads.value.count == 2)
        #expect(changes.isEmpty)

        await model.confirm(previewID: preview.previewId)
        let keys = server.resolutions.value.map(\.key)
        #expect(keys[0] != keys[1])
    }

    @Test func `a failed history read after a confirm is shown`() async {
        let preview = AssistantTest.storePreview()
        let model = await loadedModel(preview)
        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .failure(AppError(kind: .server, code: "INTERNAL", message: "服务暂时不可用")))

        await inChineseAsync { await model.confirm(previewID: preview.previewId) }

        #expect(model.toasts.current?.message == "服务暂时不可用")
    }

    // MARK: Names on the cards

    /// The store page's own reads name the people and the services; nothing more is asked for.
    @Test func `a card takes its names from the members and the catalog the store already read`() async throws {
        let preview = try #require(SampleData.assistantHistory.turns[1].preview)
        let model = AssistantTest.model {
            server.install(into: &$0)
            $0.boardClient.currentDay = { _ in APIResponse(body: SampleData.currentBusinessDay, storeRevision: 1) }
            $0.boardClient.board = { _, _ in APIResponse(body: SampleData.board, storeRevision: 1, weeklyDispatchSettled: true) }
            $0.storeClient.catalog = { _ in APIResponse(body: SampleData.catalog, storeRevision: 1) }
            $0.storeClient.details = { _ in APIResponse(body: SampleData.storeDetails, storeRevision: 1) }
            $0.storeClient.members = { _ in APIResponse(body: SampleData.members, storeRevision: 1) }
        }
        let before = inChinese { PreviewContent(preview, context: model.previewContext(for: preview)).rows }
        #expect(before.first == PreviewRow(label: "员工", value: "未知成员"))

        await model.context.load()
        await model.readReferences(of: preview)

        let rows = inChinese { PreviewContent(preview, context: model.previewContext(for: preview)).rows }
        #expect(rows.prefix(3) == [
            PreviewRow(label: "员工", value: "Grace Wu"),
            PreviewRow(label: "开始时间", value: "12月18日 周五 6:30 PM"),
            PreviewRow(label: "项目", value: "足疗"),
        ])
        #expect(model.previewReferences.isEmpty)
    }

    @Test func `the record a waiting card names only by id is read once and stays on the card after the confirm`() async {
        let reads = LockIsolated<[String]>([])
        let networkError = AssistantTest.networkError
        let failure = LockIsolated<AppError?>(networkError)
        let preview = AssistantTest.storePreview()
        server.opening(turns: [AssistantTest.turn(1, outcome: .preview, preview: preview)])
        let model = AssistantTest.model {
            server.install(into: &$0)
            $0.workRecordClient.get = { _, id in
                reads.withValue { $0.append(id) }
                if let error = failure.value { throw error }
                return SampleData.meiRecords[3]
            }
        }
        await model.load()
        func row(_ preview: AssistantPreview) -> PreviewRow? {
            inChinese { PreviewContent(preview, context: model.previewContext(for: preview)).rows.first }
        }
        #expect(row(preview) == PreviewRow(label: "记工记录", value: "正在读取…"))

        await model.readReferences(of: preview)
        #expect(row(preview) == PreviewRow(label: "记工记录", value: "未能识别"))
        #expect(model.canResolve(preview)) // the buttons do not wait for it

        failure.setValue(nil)
        await inChineseAsync { await model.readReferences(of: preview) }
        await model.readReferences(of: preview)
        #expect(reads.value == ["rec-1", "rec-1"])
        let found = PreviewRow(label: "记工记录", value: "未知成员 · 12月18日 周五 5:00–6:00 PM · 大身体 60 分钟 · $80.00")
        #expect(row(preview) == found)

        let done = AssistantTest.storePreview(status: .consumed)
        server.resolve(.success(()))
        server.history(AssistantTest.conversationID, .success(history(with: done)))
        await model.confirm(previewID: preview.previewId)
        #expect(row(done) == found)
    }

    @Test func `an answered or expired card reads nothing`() async {
        let model = AssistantTest.model() // any read would fail the test
        for preview in [
            AssistantTest.storePreview(status: .consumed),
            AssistantTest.storePreview("preview-2", expiresAt: AssistantTest.now),
        ] {
            await model.readReferences(of: preview)
            #expect(PreviewContent(preview, context: model.previewContext(for: preview)).rows.isEmpty)
        }
        #expect(model.previewReferences.isEmpty)
    }

    @Test func `sales, lost customers and board rows are found in the lists the App already reads`() async throws {
        let model = AssistantTest.model {
            $0.salesClient.giftCardLedger = { _ in
                GiftCardLedgerResponse(nextSerialNumber: "1043", sales: [GiftCardLedgerSale(sale: SampleData.giftCardSale)])
            }
            $0.salesClient.lostCustomers = { _, date in date == SampleData.businessDate ? SampleData.lostCustomers : [] }
            $0.boardClient.board = { _, _ in APIResponse(body: SampleData.board, storeRevision: 1) }
        }
        let boardRow = try #require(SampleData.board.rows.first)
        let cases: [(AssistantPreview.Payload, String, String)] = [
            (.init(params: ["saleId": SampleData.ID.giftCardSale]), "gift_card_remove", "1042 · 12月18日 周五 · $100.00 · Helen"),
            (.init(params: ["id": SampleData.lostCustomers[0].id]), "lost_customer_remove", "12月18日 周五 3:15 PM · 2 位"),
            (.init(params: ["businessDate": "2026-12-18", "rowId": boardRow.id]), "schedule_remove_row", "Mei Lin"),
            (.init(params: ["id": SampleData.lostCustomers[0].id]), "expense_remove", "未能识别"), // no page to read it from
            (.init(params: ["saleId": "sale-deleted"]), "gift_card_restore", "未能识别"), // the ledger leaves deleted sales out
        ]
        for (payload, operation, expected) in cases {
            let preview = AssistantPreview(
                previewId: operation,
                operation: operation,
                status: .pending,
                expiresAt: .distantFuture,
                payload: payload,
            )
            await inChineseAsync { await model.readReferences(of: preview) }
            let rows = inChinese { PreviewContent(preview, context: model.previewContext(for: preview)).rows }
            #expect(rows.first?.value == expected, "\(operation)")
        }
    }

    /// The command names a lost customer only by id, and the lists are read by day.
    @Test func `a lost customer that is not in the current day's list says so, a failed read does not`() async {
        let networkError = AssistantTest.networkError
        let answer = LockIsolated<Result<[LostCustomer], AppError>>(.failure(networkError))
        let model = AssistantTest.model { $0.salesClient.lostCustomers = { _, _ in try answer.value.get() } }
        func value(_ payload: AssistantPreview.Payload, id: String = "preview") async -> String? {
            let preview = AssistantPreview(
                previewId: id,
                operation: "lost_customer_remove",
                status: .pending,
                expiresAt: .distantFuture,
                payload: payload,
            )
            return await inChineseAsync {
                await model.readReferences(of: preview)
                return PreviewContent(preview, context: model.previewContext(for: preview)).rows.first?.value
            }
        }
        let params = ["id": SampleData.lostCustomers[0].id]

        #expect(await value(.init(params: params)) == "未能识别")
        answer.setValue(.success([]))
        #expect(await value(.init(params: params)) == "今天的记录里没有这一条，请在看板核对")
        // The list of another day says nothing about the current one.
        #expect(await value(.init(params: params.merging(["businessDate": "2026-12-15"]) { $1 }), id: "dated") == "未能识别")
        // It is looked for again when the card next appears.
        answer.setValue(.success(SampleData.lostCustomers))
        #expect(await value(.init(params: params)) == "12月18日 周五 3:15 PM · 2 位")
    }
}
