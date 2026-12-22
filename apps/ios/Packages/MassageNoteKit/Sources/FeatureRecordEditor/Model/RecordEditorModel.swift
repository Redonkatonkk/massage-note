import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import Observation

/// Turns a `RecordRoute` into a form: a record on screen or a new one is ready at once; a record known only by id
/// is read first (`GET …/work-records/:id`).
@MainActor
@Observable
final class RecordEditorModel {
    private(set) var form: Loadable<RecordFormModel>

    @ObservationIgnored let route: RecordRoute
    @ObservationIgnored let store: RecordEditorStore
    @ObservationIgnored let toasts: ToastCenter
    @ObservationIgnored let finish: @MainActor (RecordEditorOutcome?) -> Void
    @ObservationIgnored @Dependency(\.workRecordClient) var workRecordClient

    init(
        route: RecordRoute,
        store: RecordEditorStore,
        toasts: ToastCenter,
        finish: @escaping @MainActor (RecordEditorOutcome?) -> Void,
    ) {
        self.route = route
        self.store = store
        self.toasts = toasts
        self.finish = finish
        switch route {
        case let .existing(record, isDayClosed, focus):
            form = .loaded(RecordFormModel(
                record: record,
                isNew: false,
                isDayClosed: isDayClosed,
                focus: focus,
                store: store,
                toasts: toasts,
                finish: finish,
            ))
        case let .new(seed):
            form = .loaded(Self.newForm(seed, store: store, toasts: toasts, finish: finish))
        case .recordID:
            form = .idle
        }
    }

    /// Reads the record of a `.recordID` route; the others are already loaded.
    func load() async {
        // A form on screen is never loaded again: it would replace what was typed and an unconfirmed write.
        guard case let .recordID(id, _, isDayClosed) = route, form.value == nil else { return }
        form = form.reloading
        do {
            let record = try await workRecordClient.get(store.storeID, id)
            // The form keeps the dependencies this model was created with (tests, previews).
            form = .loaded(withDependencies(from: self) {
                RecordFormModel(
                    record: record,
                    isNew: false,
                    isDayClosed: isDayClosed,
                    store: store,
                    toasts: toasts,
                    finish: finish,
                )
            })
        } catch {
            form = form.failing(error)
        }
    }

    func close() {
        finish(nil)
    }

    /// The form of a new record from the quick-record sheet's choices (tech spec 9.5): the seed's time on the
    /// business day being viewed, else the store's current time.
    static func newForm(
        _ seed: NewRecordSeed,
        store: RecordEditorStore,
        toasts: ToastCenter,
        finish: @escaping @MainActor (RecordEditorOutcome?) -> Void,
    ) -> RecordFormModel {
        @Dependency(\.date.now) var now
        let timeZone = store.timeZone
        let time = seed.startTime ?? StoreTime.now(in: timeZone, at: store.currentDay.now(at: now))
        let local = LocalDateTime(date: seed.businessDate, time: time)
        let startAt = (try? StoreTime.instant(local, in: timeZone)) ?? store.currentDay.now(at: now)
        let record = WorkRecord.blank(seed: seed, startAt: startAt, store: store)
        return RecordFormModel(
            record: record,
            isNew: true,
            kind: seed.mode == .placeholder ? .newPlaceholder : .detailed,
            isDayClosed: false,
            initialServiceItemID: seed.serviceItemID,
            initialPriceOptionID: seed.priceOptionID,
            store: store,
            toasts: toasts,
            finish: finish,
        )
    }
}
