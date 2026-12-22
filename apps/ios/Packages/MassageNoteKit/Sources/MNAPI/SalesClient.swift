import Dependencies
import Foundation
import MNCore
import MNModels
import MNNetworking

/// Gift card sales and lost customers (tech spec 7.7 `SalesClient`, 9.7). Changes and deletes send `version`.
public struct SalesClient: Sendable {
    /// `POST /stores/:storeId/gift-card-sales`.
    public var createGiftCardSale: @Sendable (_ storeID: String, _ input: CreateGiftCardSaleInput, _ key: IdempotencyKey) async throws
        -> GiftCardSale
    /// `PATCH /stores/:storeId/gift-card-sales/:saleId`.
    public var updateGiftCardSale: @Sendable (
        _ storeID: String,
        _ saleID: String,
        _ input: UpdateGiftCardSaleInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
    /// `DELETE /stores/:storeId/gift-card-sales/:saleId` with `{ version, reason? }`.
    public var deleteGiftCardSale: @Sendable (
        _ storeID: String,
        _ saleID: String,
        _ input: DeleteGiftCardSaleInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
    /// `GET /stores/:storeId/gift-card-sales`: the gift card ledger (owners and managers).
    public var giftCardLedger: @Sendable (_ storeID: String) async throws -> GiftCardLedgerResponse
    /// `GET /stores/:storeId/lost-customers?businessDate`. Employees get 403 `LOST_CUSTOMER_HISTORY_FORBIDDEN` for other days.
    public var lostCustomers: @Sendable (_ storeID: String, _ businessDate: BusinessDate) async throws -> [LostCustomer]
    /// `POST /stores/:storeId/lost-customers`.
    public var createLostCustomer: @Sendable (_ storeID: String, _ input: CreateLostCustomerInput, _ key: IdempotencyKey) async throws
        -> LostCustomer
    /// `PATCH /stores/:storeId/lost-customers/:id`.
    public var updateLostCustomer: @Sendable (
        _ storeID: String,
        _ lostCustomerID: String,
        _ input: UpdateLostCustomerInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
    /// `DELETE /stores/:storeId/lost-customers/:id` with `{ version }`.
    public var deleteLostCustomer: @Sendable (
        _ storeID: String,
        _ lostCustomerID: String,
        _ input: DeleteLostCustomerInput,
        _ key: IdempotencyKey,
    ) async throws -> Void
}

extension SalesClient: DependencyKey {
    public static let liveValue: SalesClient = {
        @Dependency(\.apiClient) var api
        return SalesClient(
            createGiftCardSale: { storeID, input, key in
                try await api.send(.post, "/stores/\(storeID)/gift-card-sales", body: input, idempotencyKey: key)
            },
            updateGiftCardSale: { storeID, saleID, input, key in
                try await api.send(.patch, "/stores/\(storeID)/gift-card-sales/\(saleID)", body: input, idempotencyKey: key)
            },
            deleteGiftCardSale: { storeID, saleID, input, key in
                try await api.send(.delete, "/stores/\(storeID)/gift-card-sales/\(saleID)", body: input, idempotencyKey: key)
            },
            giftCardLedger: { storeID in
                try await api.get("/stores/\(storeID)/gift-card-sales")
            },
            lostCustomers: { storeID, businessDate in
                try await api.get(
                    "/stores/\(storeID)/lost-customers",
                    query: [URLQueryItem(name: "businessDate", value: businessDate.rawValue)],
                )
            },
            createLostCustomer: { storeID, input, key in
                try await api.send(.post, "/stores/\(storeID)/lost-customers", body: input, idempotencyKey: key)
            },
            updateLostCustomer: { storeID, lostCustomerID, input, key in
                try await api.send(.patch, "/stores/\(storeID)/lost-customers/\(lostCustomerID)", body: input, idempotencyKey: key)
            },
            deleteLostCustomer: { storeID, lostCustomerID, input, key in
                try await api.send(.delete, "/stores/\(storeID)/lost-customers/\(lostCustomerID)", body: input, idempotencyKey: key)
            },
        )
    }()

    public static let testValue = SalesClient(
        createGiftCardSale: unimplemented("SalesClient.createGiftCardSale"),
        updateGiftCardSale: unimplemented("SalesClient.updateGiftCardSale"),
        deleteGiftCardSale: unimplemented("SalesClient.deleteGiftCardSale"),
        giftCardLedger: unimplemented("SalesClient.giftCardLedger"),
        lostCustomers: unimplemented("SalesClient.lostCustomers"),
        createLostCustomer: unimplemented("SalesClient.createLostCustomer"),
        updateLostCustomer: unimplemented("SalesClient.updateLostCustomer"),
        deleteLostCustomer: unimplemented("SalesClient.deleteLostCustomer"),
    )
}

public extension DependencyValues {
    /// Gift card sale and lost customer endpoints.
    var salesClient: SalesClient {
        get { self[SalesClient.self] }
        set { self[SalesClient.self] = newValue }
    }
}
