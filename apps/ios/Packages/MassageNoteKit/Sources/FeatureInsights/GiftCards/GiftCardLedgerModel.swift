import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import Observation

/// The 礼物卡 page (tech spec 9.10, design doc 5.6): `giftCardLedger()`, read on every visit and on pull to refresh;
/// no realtime refresh (tech spec 8.4). Physical cards and online accounts come from `GiftCardLedgerPresentation`.
@MainActor
@Observable
final class GiftCardLedgerModel {
    let context: StoreContext
    private(set) var ledger: Loadable<GiftCardLedgerResponse> = .idle
    private(set) var loadedAt: Date?

    @ObservationIgnored @Dependency(\.salesClient) private var salesClient
    @ObservationIgnored @Dependency(\.date) private var clock
    /// Bumped by every read; an older read's answer is dropped.
    @ObservationIgnored private var generation = 0

    init(context: StoreContext) {
        self.context = context
    }

    /// Owners and managers only (the endpoint refuses employees; AppFeature hides the tab).
    var canView: Bool { context.canManage }

    /// On every visit to the page: a card may have been sold or used meanwhile. The shown ledger stays until the answer.
    func appear() async {
        await refresh()
    }

    /// Pull to refresh and retry.
    func refresh() async {
        guard canView else { return }
        await read()
    }

    private func read() async {
        generation += 1
        let generation = generation
        ledger = ledger.reloading
        do {
            let response = try await salesClient.giftCardLedger(context.storeID)
            guard generation == self.generation else { return }
            ledger = .loaded(response)
            loadedAt = clock.now
        } catch {
            guard generation == self.generation else { return }
            ledger = ledger.failing(error)
        }
    }

    /// The first-load skeleton's shape (drawn redacted).
    var placeholder: GiftCardLedgerResponse { GiftCardLedgerPresentation.placeholder }
}
