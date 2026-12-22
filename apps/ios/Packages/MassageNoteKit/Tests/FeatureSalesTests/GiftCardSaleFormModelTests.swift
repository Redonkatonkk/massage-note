@testable import FeatureSales
import Foundation
import MNCore
import MNModels
import MNStrings
import MNTestSupport
import Testing

@MainActor
struct GiftCardSaleFormModelTests {
    private let today = SalesHarness.today
    private let owner = SampleData.ID.owner

    // MARK: Serial number on create (gift-card.test.ts, gift-card-flows.test.tsx)

    @Test func `a new sale starts from the suggested number and leaves it to the server`() async throws {
        let harness = try await SalesHarness()
        let (panel, form) = harness.createForm()
        #expect(form.identity == "1043")
        #expect(form.recognition == .serialNumber("1043"))
        #expect(form.suggestionNote == tr("默认使用系统建议号码，也可填写其他四位序列号或用户名。多人同时使用默认号码时，以保存后的号码为准。"))
        form.faceValue = 10000
        form.card = 10000
        await form.save()

        let expected = CreateGiftCardSaleInput(
            businessDate: today, faceValueCents: 10000, cashCents: 0, cardCents: 10000, operatorMembershipId: owner,
        )
        #expect(harness.writes == [.giftCard(.create(expected))])
        #expect(harness.toasts.current?.message == tr("礼物卡 %@ 已记录，金额全部计入店铺收入", "1042"))
        #expect(harness.boardReloads.value == 1)
        #expect(panel.form == nil)
    }

    @Test func `an edited serial number is sent, even the suggested one`() async throws {
        let harness = try await SalesHarness()
        let (_, form) = harness.createForm()
        form.setIdentity(" 0012 ")
        form.setIdentity("1043")
        form.faceValue = 10000
        form.cash = 10000
        await form.save()
        guard case let .giftCard(.create(input)) = harness.writes.first else {
            Issue.record("no create")
            return
        }
        #expect(input.serialNumber == "1043")
        #expect(input.isOnline == nil)
    }

    @Test func `a username is an online sale and is always sent`() async throws {
        let harness = try await SalesHarness()
        let (_, form) = harness.createForm()
        form.setIdentity(" GC-VIP-8 ")
        #expect(form.recognition == .username("GC-VIP-8"))
        form.faceValue = 5000
        form.card = 5000
        await form.save()
        guard case let .giftCard(.create(input)) = harness.writes.first else {
            Issue.record("no create")
            return
        }
        #expect(input.serialNumber == "GC-VIP-8")
        #expect(input.isOnline == nil)
    }

    @Test func `an exhausted suggestion starts blank and says so`() async throws {
        let harness = try await SalesHarness()
        var board = SampleData.board
        board.nextGiftCardSerialNumber = ""
        let (_, form) = harness.createForm(board: board)
        #expect(form.identity.isEmpty)
        #expect(form.suggestionNote == tr("自动号码已用完，可填写未使用的四位序列号或用户名。"))
    }

    @Test func `missing fields stop the save and show every message`() async throws {
        let harness = try await SalesHarness()
        let (_, form) = harness.createForm()
        form.setIdentity("   ")
        form.operatorID = ""
        #expect(form.errors.isEmpty)
        await form.save()
        #expect(harness.writes.isEmpty)
        #expect(form.errors[.identity] == tr("请填写礼物卡序列号或用户名"))
        #expect(form.errors[.operatorID] == tr("请选择操作人"))
        #expect(form.errors[.faceValue] == tr("请先输入礼物卡总金额"))
        #expect(form.errors[.payment] == tr("礼物卡付款总额必须大于 0"))

        form.faceValue = 0
        #expect(form.errors[.faceValue] == tr("礼物卡总金额必须大于 0"))
    }

    // MARK: Payable preview and mismatch

    @Test func `the payable preview uses the store's discount`() async throws {
        let harness = try await SalesHarness(details: .withGiftCardDiscount(threshold: 20000, bps: 500))
        let (_, form) = harness.createForm()
        form.faceValue = 19999
        #expect(form.payableCents == 19999)
        #expect(form.discountText == tr("本单无折扣"))
        #expect(form.discountHint == tr("面值满 %@ 时应用 %@%%", Money.usdPrecise(20000), "5.00"))
        form.faceValue = 20000
        #expect(form.discountCents == 1000)
        #expect(form.payableCents == 19000)
        #expect(form.discountText == tr("%@%% · -%@", "5.00", Money.usdPrecise(1000)))
        #expect(form.discountHint == nil)
    }

    @Test func `a payment matching the payable amount saves at once`() async throws {
        let harness = try await SalesHarness(details: .withGiftCardDiscount(threshold: 20000, bps: 500))
        let (_, form) = harness.createForm()
        form.faceValue = 20000
        form.cash = 5000
        form.card = 14000
        #expect(!form.paymentDiffers)
        #expect(form.actualDiscount == .discount(percent: "5", cents: 1000))
        await form.save()
        #expect(!form.isConfirmingMismatch)
        #expect(harness.writes.count == 1)
    }

    @Test func `a payment different from the payable amount asks first`() async throws {
        let harness = try await SalesHarness(details: .withGiftCardDiscount(threshold: 20000, bps: 500))
        let (_, form) = harness.createForm()
        form.faceValue = 20000
        form.card = 20000
        #expect(form.paymentDiffers)
        await form.save()
        #expect(form.isConfirmingMismatch)
        #expect(harness.writes.isEmpty)

        await form.confirmMismatch()
        #expect(!form.isConfirmingMismatch)
        let expected = CreateGiftCardSaleInput(
            businessDate: today, faceValueCents: 20000, cashCents: 0, cardCents: 20000, operatorMembershipId: owner,
        )
        #expect(harness.writes == [.giftCard(.create(expected))])
    }

    @Test func `the operator defaults to the current member`() async throws {
        let harness = try await SalesHarness()
        let (_, form) = harness.createForm()
        #expect(form.operatorID == owner)
        #expect(form.operators.map(\.name) == SampleData.members.map(\.displayName))
        let mei = SampleData.members[1].id
        form.operatorID = mei
        form.faceValue = 10000
        form.card = 10000
        await form.save()
        guard case let .giftCard(.create(input)) = harness.writes.first else {
            Issue.record("no create")
            return
        }
        #expect(input.operatorMembershipId == mei)
    }

    // MARK: Edit and delete

    @Test func `a change sends the version and every field`() async throws {
        let harness = try await SalesHarness()
        let (panel, form) = harness.editForm()
        #expect(form.identity == "1042")
        #expect(form.suggestionNote == nil)
        form.cash = 5000
        form.card = 5000
        await form.save()
        let expected = UpdateGiftCardSaleInput(
            version: 1, serialNumber: "1042", faceValueCents: 10000, cashCents: 5000, cardCents: 5000,
            operatorMembershipId: owner,
        )
        #expect(harness.writes == [.giftCard(.update(saleID: SampleData.ID.giftCardSale, expected))])
        #expect(harness.toasts.current?.message == tr("礼物卡销售记录已更新"))
        #expect(harness.boardReloads.value == 1)
        #expect(panel.form == nil)
    }

    @Test func `a change keeps the rule saved with the sale`() async throws {
        let harness = try await SalesHarness()
        let sale = GiftCardSale.sample(face: 20000, cash: 0, card: 19000, threshold: 20000, rateBps: 500)
        let (_, form) = harness.editForm(sale)
        #expect(form.payableCents == 19000)
        #expect(!form.paymentDiffers)
    }

    @Test func `a blank identity cannot be saved on a change`() async throws {
        let harness = try await SalesHarness()
        let (_, form) = harness.editForm()
        form.setIdentity("")
        await form.save()
        #expect(harness.writes.isEmpty)
        #expect(form.errors[.identity] == tr("请填写礼物卡序列号或用户名"))
    }

    @Test func `delete sends the version and the trimmed reason`() async throws {
        let harness = try await SalesHarness()
        let (panel, form) = harness.editForm()
        form.beginDelete()
        #expect(form.isConfirmingDelete)
        form.setDeleteReason("  wrong card  ")
        await form.confirmDelete()
        let input = DeleteGiftCardSaleInput(version: 1, reason: "wrong card")
        #expect(harness.writes == [.giftCard(.delete(saleID: SampleData.ID.giftCardSale, input))])
        #expect(harness.toasts.current?.message == tr("礼物卡销售记录已删除"))
        #expect(panel.form == nil)
    }

    @Test func `delete without a reason leaves it out`() async throws {
        let harness = try await SalesHarness()
        let (_, form) = harness.editForm()
        form.beginDelete()
        form.setDeleteReason("   ")
        await form.confirmDelete()
        #expect(harness.writes == [.giftCard(.delete(saleID: SampleData.ID.giftCardSale, DeleteGiftCardSaleInput(version: 1)))])
    }

    // MARK: Outcomes

    @Test func `an unknown result offers a retry with the same body and key`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.networkDown])
        let (panel, form) = harness.createForm()
        form.faceValue = 10000
        form.card = 10000
        await form.save()
        #expect(form.uncertainWrite != nil)
        #expect(form.isLocked)
        #expect(panel.form != nil)
        #expect(harness.boardReloads.value == 1)

        await form.save()
        #expect(harness.writes.count == 1)

        await form.retry()
        #expect(harness.writes.count == 2)
        #expect(harness.writes[0] == harness.writes[1])
        #expect(harness.keys[0] == harness.keys[1])
        #expect(panel.form == nil)
    }

    @Test func `a refused write keeps the form and the next try uses a new key`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.refused("VALIDATION_ERROR")])
        let (panel, form) = harness.createForm()
        form.faceValue = 10000
        form.card = 10000
        await form.save()
        #expect(harness.toasts.current?.message == "refused VALIDATION_ERROR")
        #expect(panel.form === form)
        #expect(form.faceValue == 10000)
        #expect(form.uncertainWrite == nil)

        await form.save()
        #expect(harness.writes.count == 2)
        #expect(harness.keys[0] != harness.keys[1])
    }

    @Test func `a version conflict shows the server's copy and never resends`() async throws {
        let harness = try await SalesHarness()
        let latest = try GiftCardSale.sample(cash: 2000, card: 8000, version: 2).latestResource()
        harness.server.writeFailures.setValue([
            .refused("GIFT_CARD_SALE_VERSION_CONFLICT", kind: .conflict, latest: latest),
        ])
        let (panel, form) = harness.editForm()
        form.cash = 10000
        form.card = 0
        await form.save()
        #expect(harness.writes.count == 1)
        #expect(form.latestCopy?.version == 2)
        #expect(form.latestCopy?.cashCents == 2000)
        #expect(form.cash == 10000)
        #expect(panel.form === form)
        #expect(harness.boardReloads.value == 1)

        form.adoptLatest()
        #expect(form.latestCopy == nil)
        #expect(form.sale?.version == 2)
        #expect(form.cash == 2000)
        #expect(form.card == 8000)
        await form.save()
        guard case let .giftCard(.update(_, input)) = harness.writes.last else {
            Issue.record("no update")
            return
        }
        #expect(input.version == 2)
        #expect(harness.keys[0] != harness.keys[1])
    }

    @Test func `a conflict without a copy only reports it`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.refused("BUSINESS_DAY_CLOSED", kind: .conflict)])
        let (panel, form) = harness.createForm()
        form.faceValue = 10000
        form.card = 10000
        await form.save()
        #expect(form.latestCopy == nil)
        #expect(harness.toasts.current?.message == "refused BUSINESS_DAY_CLOSED")
        #expect(panel.form === form)
        #expect(harness.boardReloads.value == 1)
        #expect(harness.writes.count == 1)
    }

    // MARK: Leaving

    @Test func `an untouched form closes at once`() async throws {
        let harness = try await SalesHarness()
        let (created, newSale) = harness.createForm()
        #expect(!newSale.blocksInteractiveDismiss)
        newSale.requestClose()
        #expect(created.form == nil)

        let (edited, saved) = harness.editForm()
        #expect(!saved.blocksInteractiveDismiss)
        saved.requestClose()
        #expect(edited.form == nil)
        #expect(harness.boardReloads.value == 0)
    }

    @Test func `typed changes ask before they are dropped, and block the swipe`() async throws {
        let harness = try await SalesHarness()
        let (panel, form) = harness.createForm()
        form.faceValue = 10000
        #expect(form.blocksInteractiveDismiss)
        form.requestClose()
        #expect(form.isConfirmingDiscard)
        #expect(!form.isConfirmingUnconfirmedClose)
        #expect(panel.form === form)

        await form.close()
        #expect(!form.isConfirmingDiscard)
        #expect(panel.form == nil)
        #expect(harness.writes.isEmpty)
        #expect(harness.boardReloads.value == 0)
    }

    /// Entering the sale again would use a new key, and the server would record a second sale.
    @Test func `closing after an unknown result asks first, and 重试 there still uses the same key`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.networkDown])
        let (panel, form) = harness.createForm()
        form.faceValue = 10000
        form.card = 10000
        await form.save()
        #expect(form.blocksInteractiveDismiss)
        form.requestClose()
        #expect(form.isConfirmingUnconfirmedClose)
        #expect(!form.isConfirmingDiscard)
        #expect(panel.form === form)

        await form.retry()
        #expect(harness.writes.count == 2)
        #expect(harness.writes[0] == harness.writes[1])
        #expect(harness.keys[0] == harness.keys[1])
        #expect(panel.form == nil)
    }

    @Test func `closing in spite of an unknown deletion reads the board once more`() async throws {
        let harness = try await SalesHarness()
        harness.server.writeFailures.setValue([.networkDown])
        let (panel, form) = harness.editForm()
        form.beginDelete()
        await form.confirmDelete()
        #expect(!form.hasChanges)
        #expect(form.blocksInteractiveDismiss)
        #expect(harness.boardReloads.value == 1)
        form.requestClose()
        #expect(form.isConfirmingUnconfirmedClose)

        await form.close()
        #expect(panel.form == nil)
        #expect(!form.isConfirmingUnconfirmedClose)
        #expect(harness.writes.count == 1)
        #expect(harness.boardReloads.value == 2)
    }

    @Test func `the server's copy, once taken over, is no change of the user's`() async throws {
        let harness = try await SalesHarness()
        let latest = try GiftCardSale.sample(cash: 2000, card: 8000, version: 2).latestResource()
        harness.server.writeFailures.setValue([
            .refused("GIFT_CARD_SALE_VERSION_CONFLICT", kind: .conflict, latest: latest),
        ])
        let (panel, form) = harness.editForm()
        form.cash = 10000
        form.card = 0
        await form.save()
        #expect(form.hasChanges)
        form.adoptLatest()
        #expect(!form.hasChanges)
        form.requestClose()
        #expect(panel.form == nil)
    }
}
