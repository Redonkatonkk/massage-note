import MNAPI
import MNCore
import MNModels
import MNSession

// The names and records behind the confirm cards of `AssistantModel`.

extension AssistantModel {
    /// Everything a card needs to write its preview for a person.
    func previewContext(for preview: AssistantPreview) -> PreviewContext {
        let employee = context.canManage ? nil : PreviewEmployee(membershipID: context.membershipID, displayName: context.displayName)
        return PreviewContext(
            names: PreviewNames(members: context.members, catalog: context.catalog, employee: employee),
            references: references(of: preview),
            timeZone: context.timeZone,
            today: context.currentDay.businessDate,
            employee: employee,
        )
    }

    private func references(of preview: AssistantPreview) -> PreviewReferences {
        if let known = previewReferences[preview.previewId] { return known }
        guard phase(of: preview).isActionable else { return .unread }
        return referenceRequest(for: preview) == nil ? .read([:]) : .reading
    }

    /// Looks up the record that a card waiting for an answer names only by id, because `删除记工` without the person,
    /// the time and the amount cannot be checked. The buttons do not wait for it. A read that failed or did not find the
    /// record is tried again when the card next appears.
    func readReferences(of preview: AssistantPreview) async {
        if case let .read(found) = previewReferences[preview.previewId], !found.isEmpty { return }
        guard phase(of: preview).isActionable, let request = referenceRequest(for: preview) else { return }
        do {
            previewReferences[preview.previewId] = try await lookUp(request, context: previewContext(for: preview))
        } catch {
            if !AppError(error).isCancellation { previewReferences[preview.previewId] = .read([:]) }
        }
    }

    private func referenceRequest(for preview: AssistantPreview) -> PreviewReferenceRequest? {
        PreviewReferenceRequest(preview, today: context.currentDay.businessDate)
    }

    /// The text of each record found, by its id, or that the current day does not have it.
    private func lookUp(_ request: PreviewReferenceRequest, context: PreviewContext) async throws -> PreviewReferences {
        switch request {
        case let .workRecord(id):
            let record = try await workRecordClient.get(storeID, id)
            return .read([id.lowercased(): PreviewReferenceText.workRecord(record, context: context)])
        case let .giftCardSale(id):
            // The ledger is refused to an employee (403), who may change only the current day's sales anyway: those are on
            // the board.
            let isEmployee = context.employee != nil
            let sales = if isEmployee {
                try await boardClient.board(storeID, context.today).body.giftCardSales
            } else {
                try await ledgerSales()
            }
            guard let sale = sales.first(where: { $0.id == id }) else { return isEmployee ? .absentToday : .read([:]) }
            return .read([id.lowercased(): PreviewReferenceText.giftCardSale(sale, context: context)])
        case let .lostCustomer(id, date):
            // The command does not say of which day the record is and the server has no read by id, so a record of another
            // day cannot be found.
            guard let record = try await salesClient.lostCustomers(storeID, date).first(where: { $0.id == id }) else {
                return date == context.today ? .absentToday : .read([:])
            }
            return .read([id.lowercased(): PreviewReferenceText.lostCustomer(record, context: context)])
        case let .boardRows(date):
            let rows = try await boardClient.board(storeID, date).body.rows
            let texts = rows.map { ($0.id.lowercased(), PreviewReferenceText.boardRow($0, context: context)) }
            return .read(Dictionary(texts) { first, _ in first })
        }
    }

    /// Every sale of the store that is not deleted.
    private func ledgerSales() async throws -> [GiftCardSale] {
        let ledger = try await salesClient.giftCardLedger(storeID)
        return ledger.sales.map(\.sale) + (ledger.onlineAccounts ?? []).flatMap(\.sales)
    }
}
