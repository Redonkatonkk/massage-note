import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import Observation

/// `删除这家店` in the account deletion flow (tech spec 9.13 step 2), ported from `deleteStore` in
/// apps/web/app/manage/manage-page-client.tsx: type the store name, give a reason, then `GET /stores/:storeId` for the
/// version and `DELETE /stores/:storeId` with `{ version, reason }`.
@MainActor
@Observable
final class DeleteStoreModel {
    /// Where an error of the form shows.
    enum Field: Equatable, Sendable {
        case name
        case reason
    }

    /// The store; its name follows the server's copy after a 409.
    private(set) var store: OwnedStore
    var typedName = ""
    var reason = ""
    private(set) var isDeleting = false
    private(set) var error: (field: Field, message: String)?
    /// The deletion that may or may not have run: `重试` sends this body again with its key (tech spec 7.6).
    private(set) var uncertain: (input: DeleteStoreInput, key: IdempotencyKey)?

    /// Called once the store is deleted; the sheet closes.
    @ObservationIgnored var onDeleted: @MainActor (OwnedStore) -> Void = { _ in }
    /// Called when a deletion may or may not have run: the sheet stays with `重试`, but it may also be closed.
    @ObservationIgnored var onUnconfirmed: @MainActor () -> Void = {}

    /// One key per opening of the sheet; kept for the retry of an unconfirmed deletion, replaced after a refusal.
    @ObservationIgnored private var key: IdempotencyKey
    @ObservationIgnored private let toasts: ToastCenter

    @ObservationIgnored @Dependency(\.storeClient) private var storeClient
    @ObservationIgnored @Dependency(\.uuid) private var uuid

    init(store: OwnedStore, toasts: ToastCenter) {
        @Dependency(\.uuid) var uuid
        self.store = store
        self.toasts = toasts
        key = IdempotencyKey(uuid: uuid())
    }

    /// The reason as sent.
    var trimmedReason: String {
        reason.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The button retries the unconfirmed deletion (`重试`): the reason is still the one it sent.
    var offersRetry: Bool {
        uncertain.map { $0.input.reason == trimmedReason } ?? false
    }

    /// The button is enabled: the name matches and a reason is given.
    var canDelete: Bool {
        !isDeleting && ProfileRules.confirmsStoreName(typedName, storeName: store.name) && !trimmedReason.isEmpty
    }

    func errorMessage(for field: Field) -> String? {
        error?.field == field ? error?.message : nil
    }

    /// Caps the reason at its limit and clears a refusal.
    func edited() {
        let capped = ProfileRules.cappedReason(reason)
        if capped != reason { reason = capped }
        error = nil
    }

    /// `删除店铺` (or `重试` after an unconfirmed deletion).
    func delete() async {
        guard !isDeleting else { return }
        guard ProfileRules.confirmsStoreName(typedName, storeName: store.name) else {
            error = (.name, tr("请输入店铺名称“%@”确认删除", store.name))
            return
        }
        guard !trimmedReason.isEmpty else {
            error = (.reason, tr("请填写删除店铺原因"))
            return
        }
        error = nil
        isDeleting = true
        defer { isDeleting = false }
        if let uncertain, offersRetry {
            await send(uncertain.input, key: uncertain.key)
            return
        }
        if uncertain != nil { key = IdempotencyKey(uuid: uuid()) }
        uncertain = nil
        let details: StoreDetails
        do {
            details = try await storeClient.details(store.id).body
        } catch {
            toasts.show(AppError(error))
            return
        }
        guard ProfileRules.confirmsStoreName(typedName, storeName: details.name) else {
            renamed(to: details.name)
            return
        }
        await send(DeleteStoreInput(version: details.version, reason: trimmedReason), key: key)
    }

    private func send(_ input: DeleteStoreInput, key: IdempotencyKey) async {
        let storeID = store.id
        let outcome = await WriteOutcome.perform { try await storeClient.deleteStore(storeID, input, key) }
        switch outcome {
        case .succeeded:
            uncertain = nil
            onDeleted(store)
        case let .uncertain(failure):
            guard !failure.isCancellation else { return }
            uncertain = (input, key)
            onUnconfirmed()
        case let .failed(failure):
            uncertain = nil
            self.key = IdempotencyKey(uuid: uuid())
            // 409 `STORE_VERSION_CONFLICT` carries the store as it is now: show its name, never resend by itself.
            if failure.kind == .conflict, let data = failure.latestResourceData,
               let latest = try? MNJSON.decoder.decode(StoreDetails.self, from: data),
               latest.name != store.name {
                renamed(to: latest.name)
            }
            toasts.show(failure)
        }
    }

    /// The store was renamed elsewhere: the typed name no longer confirms it.
    private func renamed(to name: String) {
        store.name = name
        error = (.name, tr("店铺名称已更改，请输入“%@”确认删除", name))
    }
}
