import Dependencies
@testable import FeatureSales
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNSharedUI
import MNTestSupport

/// A write as the server received it, with its key.
nonisolated enum SentSalesWrite: Equatable, Sendable {
    case giftCard(GiftCardSaleWrite)
    case lostCustomer(LostCustomerWrite)
}

/// Plays the sales endpoints: answers the lost customer read with the current list, records every write with its
/// key, and fails reads and writes on request.
final nonisolated class SalesServer: Sendable {
    let lostCustomers = LockIsolated(SampleData.lostCustomers)
    let lostReads = LockIsolated<[BusinessDate]>([])
    let writes = LockIsolated<[SentSalesWrite]>([])
    let keys = LockIsolated<[IdempotencyKey]>([])
    /// Consumed one per read; a read with none left succeeds.
    let readFailures = LockIsolated<[AppError]>([])
    /// Consumed one per write; a write with none left succeeds.
    let writeFailures = LockIsolated<[AppError]>([])
    /// What `createGiftCardSale` answers.
    let created = LockIsolated(SampleData.giftCardSale)

    func readLost(_ date: BusinessDate) throws -> [LostCustomer] {
        lostReads.withValue { $0.append(date) }
        if let failure = readFailures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
        return lostCustomers.value
    }

    func write(_ write: SentSalesWrite, _ key: IdempotencyKey) throws {
        writes.withValue { $0.append(write) }
        keys.withValue { $0.append(key) }
        if let failure = writeFailures.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) { throw failure }
    }

    func install(_ values: inout DependencyValues) {
        values.salesClient.createGiftCardSale = { _, input, key in
            try self.write(.giftCard(.create(input)), key)
            return self.created.value
        }
        values.salesClient.updateGiftCardSale = { _, id, input, key in
            try self.write(.giftCard(.update(saleID: id, input)), key)
        }
        values.salesClient.deleteGiftCardSale = { _, id, input, key in
            try self.write(.giftCard(.delete(saleID: id, input)), key)
        }
        values.salesClient.lostCustomers = { _, date in try self.readLost(date) }
        values.salesClient.createLostCustomer = { _, input, key in
            try self.write(.lostCustomer(.create(input)), key)
            return SampleData.lostCustomers[0]
        }
        values.salesClient.updateLostCustomer = { _, id, input, key in
            try self.write(.lostCustomer(.update(id: id, input)), key)
        }
        values.salesClient.deleteLostCustomer = { _, id, input, key in
            try self.write(.lostCustomer(.delete(id: id, input)), key)
        }
    }
}

/// SampleData's store at 18:15 on 2026-12-18 with its current day, settings and members read, wired to a
/// `SalesServer`. Models are created with the same dependencies.
@MainActor
struct SalesHarness {
    static let owner = SampleData.ownerMe.memberships[0]
    static let employee = SampleData.employeeMe.memberships[0]
    static let today = SampleData.businessDate

    let context: StoreContext
    let server: SalesServer
    let toasts: ToastCenter
    /// How many times a panel called `onChanged` (the board re-read).
    let boardReloads = LockIsolated(0)
    private let configure: @Sendable (inout DependencyValues) -> Void

    init(membership: MembershipSummary = owner, details: StoreDetails = SampleData.storeDetails) async throws {
        let server = SalesServer()
        let configure: @Sendable (inout DependencyValues) -> Void = { values in
            values.date = .constant(SampleData.serverTime)
            values.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            values.uuid = .incrementing
            values.boardClient.currentDay = { _ in APIResponse(body: SampleData.currentBusinessDay) }
            values.storeClient.details = { _ in APIResponse(body: details) }
            values.storeClient.catalog = { _ in APIResponse(body: SampleData.catalog) }
            values.storeClient.members = { _ in APIResponse(body: SampleData.members) }
            server.install(&values)
        }
        let context = withDependencies(configure) {
            StoreContext(membership: membership, memberships: [membership])
        }
        try await context.refreshCurrentDay()
        try await context.refreshStoreData()
        self.context = context
        self.server = server
        self.configure = configure
        toasts = ToastCenter()
    }

    func giftCards() -> GiftCardSalesModel {
        let reloads = boardReloads
        return withDependencies(configure) {
            GiftCardSalesModel(context: context, toasts: toasts) { reloads.withValue { $0 += 1 } }
        }
    }

    func lostCustomers(date: BusinessDate = today, isDayClosed: Bool = false) -> LostCustomersModel {
        withDependencies(configure) {
            LostCustomersModel(context: context, toasts: toasts, businessDate: date, isDayClosed: isDayClosed)
        }
    }

    /// The panel's form for a new sale on the sample board.
    func createForm(board: BoardResponse = SampleData.board) -> (GiftCardSalesModel, GiftCardSaleFormModel) {
        let panel = giftCards()
        panel.openCreate(board: board)
        guard let form = panel.form else { fatalError("no form") }
        return (panel, form)
    }

    /// The panel's form for `sale`.
    func editForm(_ sale: GiftCardSale = SampleData.giftCardSale) -> (GiftCardSalesModel, GiftCardSaleFormModel) {
        let panel = giftCards()
        var board = SampleData.board
        board.giftCardSales = [sale]
        panel.openEdit(sale, board: board)
        guard let form = panel.form else { fatalError("no form") }
        return (panel, form)
    }

    var writes: [SentSalesWrite] { server.writes.value }
    var keys: [IdempotencyKey] { server.keys.value }
    var reads: Int { server.lostReads.value.count }

    /// Waits (bounded) until `condition` holds; for reads started by realtime changes.
    func eventually(_ condition: () -> Bool) async -> Bool {
        for _ in 0 ..< 2000 {
            if condition() { return true }
            await Task.yield()
        }
        return condition()
    }

    /// Lets background work (a subscription, a queued read) run.
    func settle() async {
        for _ in 0 ..< 100 {
            await Task.yield()
        }
    }
}

nonisolated extension AppError {
    static let networkDown = AppError(kind: .network, code: AppError.Code.network)

    static func refused(_ code: String, kind: AppError.Kind = .validation, latest: Data? = nil) -> AppError {
        AppError(kind: kind, code: code, message: "refused \(code)", latestResourceData: latest)
    }
}

nonisolated extension GiftCardSale {
    /// SampleData's sale with other values.
    static func sample(
        id: String = SampleData.ID.giftCardSale,
        serial: String = "1042",
        isOnline: Bool = false,
        face: Cents = 10000,
        cash: Cents = 0,
        card: Cents = 10000,
        threshold: Cents = 0,
        rateBps: Int = 0,
        version: Int = 1,
        operatorID: String = SampleData.ID.owner,
        operatorName: String = "Helen",
    ) -> GiftCardSale {
        var sale = SampleData.giftCardSale
        sale.id = id
        sale.serialNumber = serial
        sale.isOnline = isOnline
        sale.faceValueCents = face
        sale.cashCents = cash
        sale.cardCents = card
        sale.amountCents = cash + card
        sale.discountThresholdCents = threshold
        sale.discountRateBps = rateBps
        sale.version = version
        sale.operatorMembershipId = operatorID
        sale.operator = .init(id: operatorID, displayName: operatorName, role: .employee, status: "ACTIVE")
        return sale
    }

    /// The sale as a 409's `latestResource` (JSON as the server writes it).
    func latestResource() throws -> Data {
        let object: [String: Any] = [
            "id": id, "businessDate": businessDate.rawValue, "serialNumber": serialNumber, "isOnline": isOnline ?? false,
            "faceValueCents": faceValueCents, "discountThresholdCents": discountThresholdCents,
            "discountRateBps": discountRateBps, "discountCents": discountCents, "cashCents": cashCents,
            "cardCents": cardCents, "amountCents": amountCents, "operatorMembershipId": operatorMembershipId,
            "operator": [
                "id": self.operator.id, "displayName": self.operator.displayName, "role": "EMPLOYEE", "status": "ACTIVE",
            ],
            "version": version, "deletedAt": NSNull(), "deletedBy": NSNull(), "deleteReason": NSNull(),
            "createdAt": "2026-12-18T19:40:00.000Z", "updatedAt": "2026-12-18T20:10:00.000Z",
        ]
        return try JSONSerialization.data(withJSONObject: object)
    }
}

nonisolated extension StoreDetails {
    /// SampleData's settings with the automatic gift card discount on.
    static func withGiftCardDiscount(threshold: Cents, bps: Int) -> StoreDetails {
        var details = SampleData.storeDetails
        details.giftCardAutoDiscountEnabled = true
        details.giftCardAutoDiscountThresholdCents = threshold
        details.giftCardAutoDiscountBps = bps
        return details
    }
}
