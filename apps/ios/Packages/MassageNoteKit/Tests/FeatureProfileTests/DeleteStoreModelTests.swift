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

/// `DeleteStoreModel`: `删除这家店` in the deletion flow; the version comes from `GET /stores/:storeId` (tech spec
/// 9.13 step 2), the name is typed to confirm and a reason is required (`deleteStoreSchema`).
struct DeleteStoreModelTests {
    let spy = ProfileSpy()
    let toasts = ToastCenter()
    let deleted = LockIsolated<[OwnedStore]>([])
    let unconfirmed = LockIsolated(0)

    static let willow = OwnedStore(id: SampleData.ID.store, name: "Willow Massage")

    func model() -> DeleteStoreModel {
        let model = withDependencies(spy.install) {
            DeleteStoreModel(store: Self.willow, toasts: toasts)
        }
        model.onDeleted = { [deleted] store in deleted.withValue { $0.append(store) } }
        model.onUnconfirmed = { [unconfirmed] in unconfirmed.withValue { $0 += 1 } }
        return model
    }

    func filledModel() -> DeleteStoreModel {
        let model = model()
        model.typedName = "Willow Massage"
        model.reason = "  Closing the business  "
        return model
    }

    @Test func `the store name must be typed exactly`() async {
        let model = model()
        model.reason = "Closing"
        model.typedName = "willow massage"
        #expect(!model.canDelete)
        await model.delete()
        #expect(model.errorMessage(for: .name) == tr("请输入店铺名称“%@”确认删除", "Willow Massage"))
        #expect(spy.detailsReads.value.isEmpty)

        model.typedName = " Willow Massage "
        #expect(model.canDelete)
    }

    @Test func `a reason is required`() async {
        let model = model()
        model.typedName = "Willow Massage"
        model.reason = "   "
        #expect(!model.canDelete)
        await model.delete()
        #expect(model.errorMessage(for: .reason) == tr("请填写删除店铺原因"))
        #expect(spy.storeDeletions.value.isEmpty)
    }

    @Test func `the reason is capped at 500 characters`() {
        let model = model()
        model.reason = String(repeating: "r", count: 510)
        model.edited()
        #expect(model.reason.count == 500)
    }

    @Test func `deleting reads the version first and sends it with the trimmed reason`() async {
        spy.details.withValue { $0.version = 9 }
        let model = filledModel()
        await model.delete()
        #expect(spy.detailsReads.value == [SampleData.ID.store])
        #expect(spy.storeDeletions.value == [
            .init(storeID: SampleData.ID.store, input: DeleteStoreInput(version: 9, reason: "Closing the business"), key: Sample.key(0)),
        ])
        #expect(deleted.value == [Self.willow])
        #expect(!model.isDeleting)
    }

    @Test func `a failed version read sends nothing`() async {
        spy.detailsScript.fail(Sample.networkError)
        let model = filledModel()
        await model.delete()
        #expect(spy.storeDeletions.value.isEmpty)
        #expect(toasts.current?.message == Sample.networkError.displayMessage)
        #expect(deleted.value.isEmpty)
    }

    @Test func `a store renamed elsewhere must be confirmed again`() async {
        spy.details.withValue { $0.name = "Willow Spa" }
        let model = filledModel()
        await model.delete()
        #expect(spy.storeDeletions.value.isEmpty)
        #expect(model.store.name == "Willow Spa")
        #expect(model.errorMessage(for: .name) == tr("店铺名称已更改，请输入“%@”确认删除", "Willow Spa"))
        #expect(!model.canDelete)
    }

    @Test func `an unconfirmed deletion is retried with the same body and key`() async {
        spy.storeDeleteScript.fail(Sample.networkError)
        let model = filledModel()
        await model.delete()
        #expect(model.offersRetry)
        #expect(deleted.value.isEmpty)
        // The page is told at once: the sheet may be closed instead.
        #expect(unconfirmed.value == 1)

        spy.details.withValue { $0.version = 5 }
        await model.delete()
        #expect(unconfirmed.value == 1)
        #expect(spy.detailsReads.value.count == 1)
        #expect(spy.storeDeletions.value.map(\.key) == [Sample.key(0), Sample.key(0)])
        #expect(spy.storeDeletions.value.map(\.input.version) == [4, 4])
        #expect(deleted.value == [Self.willow])
    }

    @Test func `a new reason after an unconfirmed deletion reads again with a new key`() async {
        spy.storeDeleteScript.fail(Sample.networkError)
        let model = filledModel()
        await model.delete()
        model.reason = "Moving away"
        #expect(!model.offersRetry)

        await model.delete()
        #expect(spy.detailsReads.value.count == 2)
        #expect(spy.storeDeletions.value.map(\.key) == [Sample.key(0), Sample.key(1)])
        #expect(spy.storeDeletions.value.last?.input.reason == "Moving away")
    }

    @Test func `a version conflict shows the server's copy and never resends by itself`() async {
        let latest = {
            var store = SampleData.storeDetails
            store.name = "Willow Spa"
            store.version = 5
            return store
        }()
        let data = try? MNJSON.encoder.encode(StoreDetailsJSON(latest))
        spy.storeDeleteScript.fail(AppError(
            kind: .conflict,
            code: "STORE_VERSION_CONFLICT",
            message: "店铺设置已被其他人修改，请刷新后重试",
            latestResourceData: data,
        ))
        let model = filledModel()
        await model.delete()
        #expect(spy.storeDeletions.value.count == 1)
        #expect(model.store.name == "Willow Spa")
        #expect(toasts.current?.message == "店铺设置已被其他人修改，请刷新后重试")
        #expect(deleted.value.isEmpty)

        model.typedName = "Willow Spa"
        spy.details.setValue(latest)
        await model.delete()
        #expect(spy.storeDeletions.value.map(\.key) == [Sample.key(0), Sample.key(1)])
        #expect(spy.storeDeletions.value.last?.input.version == 5)
    }

    @Test func `another refusal is a toast and keeps the form`() async {
        spy.storeDeleteScript.fail(Sample.forbidden)
        let model = filledModel()
        await model.delete()
        #expect(toasts.current?.message == Sample.forbidden.displayMessage)
        #expect(model.typedName == "Willow Massage")
        #expect(!model.offersRetry)
        #expect(unconfirmed.value == 0)
    }
}

/// The JSON a server sends for a store, enough for `StoreDetails` to decode.
private nonisolated struct StoreDetailsJSON: Encodable {
    let id: String
    let storeCode: String
    let name: String
    let timezone: String
    let businessCutoffLocal: String
    let globalCommissionBps: Int
    let status: String
    let version: Int
    let mondayThursdayAutoDiscountEnabled = false
    let mondayThursdayAutoDiscountThresholdCents = 0
    let mondayThursdayAutoDiscountAmountCents = 0
    let giftCardAutoDiscountEnabled = false
    let giftCardAutoDiscountThresholdCents = 0
    let giftCardAutoDiscountBps = 0
    let closingDefaultLocale = "zh_CN"
    let automaticDispatchEnabled = true

    init(_ store: StoreDetails) {
        id = store.id
        storeCode = store.storeCode
        name = store.name
        timezone = store.timezone
        businessCutoffLocal = store.businessCutoffLocal
        globalCommissionBps = store.globalCommissionBps
        status = store.status
        version = store.version
    }
}
