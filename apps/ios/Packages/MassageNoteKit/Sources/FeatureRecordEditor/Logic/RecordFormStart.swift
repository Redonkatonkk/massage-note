import Foundation
import MNCore
import MNModels

// The editor's starting values (the `useState` initializers of apps/web/app/record-editor.tsx) and the unsaved
// record a new detailed record starts from (apps/web/lib/new-work-record.ts).

/// A form's first draft and the baseline its changes are measured against.
struct RecordFormStart {
    var draft: RecordDraft
    var baseline: RecordBaseline
    /// The last duration that was valid; a blank or invalid duration field keeps using it for the end time.
    var lastValidServiceDuration: Int

    /// - Parameters:
    ///   - initialServiceItemID: a new record's service from the quick-record sheet; ignored for saved records.
    ///   - initialPriceOptionID: a new record's price option, when the seed carries one of that service's options.
    init(
        record: WorkRecord,
        isNew: Bool,
        initialServiceItemID: String? = nil,
        initialPriceOptionID: String? = nil,
        catalog: CatalogResponse,
        timeZone: TimeZone,
    ) {
        let service = record.serviceSnapshot
        let initialItem = isNew ? catalog.activeService(initialServiceItemID) : nil
        let initialOption = initialItem.flatMap { item in
            item.priceOptions.first { $0.id == initialPriceOptionID } ?? defaultServicePriceOption(item.priceOptions)
        }
        let saved = savedPriceChoice(for: service, catalog: catalog)
        let initialServiceDuration = service?.durationMinutes ?? initialOption?.durationMinutes ?? record.actualDurationMinutes
        let initialStart = StoreTime.local(record.startAt, in: timeZone)
        let initialEnd: LocalDateTime? = if let initialOption {
            try? StoreTime.sameDayRecordTimeAfterDuration(initialStart, durationMinutes: initialOption.durationMinutes, timeZone: timeZone)
        } else {
            record.endAt.map { StoreTime.local($0, in: timeZone) }
        }
        let initialAddons = record.addonSnapshots.map { item in
            AddonDraft(
                key: item.id,
                sourceItemID: item.sourceAddonItemId ?? customItemID,
                name: item.name,
                shortName: item.shortName,
                amount: item.amountCents,
                durationMinutes: item.durationMinutes.map(String.init) ?? "",
                commissionPercent: "",
            )
        }
        let initialDiscounts = record.discountSnapshots.filter { !$0.isAutomatic }.map { item in
            DiscountDraft(
                key: item.id,
                sourceItemID: item.sourceDiscountItemId ?? customItemID,
                name: item.name,
                amount: discountText(amountCents: item.amountCents, rateBps: item.rateBps),
            )
        }
        let configured = (initialServiceDuration ?? 0) + initialAddons.reduce(0) { $0 + addonDurationValue($1) }
        let end = (try? StoreTime.automaticRecordEnd(start: initialStart, end: initialEnd, durationMinutes: configured, timeZone: timeZone))
            ?? initialEnd
        let serviceChoice: ServiceChoice = if let service {
            service.sourceServiceItemId.map(ServiceChoice.catalog) ?? .custom
        } else if let initialItem, initialOption != nil {
            .catalog(initialItem.id)
        } else {
            .unassigned
        }
        draft = RecordDraft(
            employeeID: record.employeeMembershipId,
            start: initialStart,
            end: end,
            serviceChoice: serviceChoice,
            priceChoice: initialOption?.id ?? saved,
            serviceName: service?.name ?? initialItem?.fullName ?? "",
            serviceShortName: service?.shortName ?? initialItem?.shortName ?? "",
            serviceDuration: initialServiceDuration.map(String.init) ?? "",
            serviceAmount: service?.amountCents ?? initialOption?.priceCents,
            serviceCommission: service.map { percentText(basisPoints: $0.commissionBps) } ?? "",
            addons: initialAddons,
            discounts: initialDiscounts,
            automaticDiscountSuppressed: record.automaticDiscountSuppressed,
            isHighlighted: record.isHighlighted,
            dispatchExclusionOverride: nil,
            cashService: record.cashServiceCents,
            cardService: record.cardServiceCents,
            usesGiftCard: !(record.giftCardSerialNumber ?? "").isEmpty || (record.giftCardServiceCents ?? 0) > 0
                || (record.giftCardTipCents ?? 0) > 0,
            giftCardSerialNumber: record.giftCardSerialNumber ?? "",
            giftCardService: record.giftCardServiceCents,
            giftCardTip: record.giftCardTipCents,
            cashTip: record.cashTipCents,
            cardTip: record.cardTipCents,
            usesHandoff: (record.handoffAmountCents ?? 0) != 0,
            handoffRecipient: record.handoffRecipientMembershipId ?? "",
            handoffAmount: record.handoffAmountCents,
            customerType: record.customerType,
            note: record.note,
        )
        baseline = RecordBaseline(
            record: record,
            initialStart: initialStart,
            initialEnd: initialEnd,
            savedPriceChoice: saved,
            initialAddons: initialAddons,
            initialDiscounts: initialDiscounts,
        )
        lastValidServiceDuration = initialServiceDuration ?? 0
    }
}

extension WorkRecord {
    /// The unsaved record a new detailed record starts from (web `newWorkRecord`): the seed's employee, day and
    /// customer type, pending, 60 minutes long from `startAt`, no service or payment; `.highlighted` and
    /// `.dispatchExcluded` seeds set their flag. Opening or closing the editor never writes it.
    static func blank(seed: NewRecordSeed, startAt: Date, store: RecordEditorStore) -> WorkRecord {
        WorkRecord(
            customerType: seed.customerType,
            id: "new",
            employeeMembershipId: seed.employeeMembershipID,
            businessDate: seed.businessDate,
            storeTimezoneSnapshot: store.timeZone.identifier,
            businessCutoffSnapshot: store.businessCutoff,
            startAt: startAt,
            endAt: startAt.addingTimeInterval(60 * 60),
            actualDurationMinutes: 60,
            status: .pendingPayment,
            mainServiceAmountCents: 0,
            addonTotalCents: 0,
            grossFeeBaseCents: 0,
            discountTotalCents: 0,
            discountedFeePerformanceCents: 0,
            mainServiceWageCents: 0,
            addonWageCents: 0,
            totalLargeFeeWageCents: 0,
            tipSettledManualFlag: false,
            largeFeeSettledManualFlag: false,
            automaticDiscountSuppressed: false,
            isHighlighted: seed.mode == .highlighted,
            isDispatchExcluded: seed.mode == .dispatchExcluded,
            note: "",
            version: 1,
        )
    }
}
