import MNCore
import MNModels

// Catalog lookups of the record editor. Ported from apps/web/lib/service-price-option.ts
// (`defaultServicePriceOption`) and the `savedPriceChoice` initializer of apps/web/app/record-editor.tsx.

extension CatalogResponse {
    /// Services the editor offers: enabled and not deleted, in catalog order.
    var activeServices: [ServiceItem] {
        serviceItems.filter { $0.isEnabled && $0.deletedAt == nil }
    }

    var activeAddons: [AddonItem] {
        addonItems.filter { $0.isEnabled && $0.deletedAt == nil }
    }

    var activeDiscounts: [DiscountItem] {
        discountItems.filter { $0.isEnabled && $0.deletedAt == nil }
    }

    /// An enabled, not deleted service with `id`.
    func activeService(_ id: String?) -> ServiceItem? {
        guard let id else { return nil }
        return activeServices.first { $0.id == id }
    }
}

/// The price option a service starts with: the one at `currentDuration`, else at 60 minutes, else at the first
/// option's duration; nil when that duration has no option or several (web `defaultServicePriceOption`).
func defaultServicePriceOption(_ options: [ServicePriceOption], currentDuration: Int? = nil) -> ServicePriceOption? {
    let duration: Int? = if let currentDuration, options.contains(where: { $0.durationMinutes == currentDuration }) {
        currentDuration
    } else if options.contains(where: { $0.durationMinutes == 60 }) {
        60
    } else {
        options.first?.durationMinutes
    }
    let matching = options.filter { $0.durationMinutes == duration }
    return matching.count == 1 ? matching[0] : nil
}

/// The price choice that stands for the saved service (web `savedPriceChoice`): its option when the catalog still
/// has it; a legacy record without an option id matches the only option of its duration and price; otherwise
/// `PriceChoice.saved`. Empty without a catalog service.
func savedPriceChoice(for service: ServiceSnapshot?, catalog: CatalogResponse) -> String {
    guard let service, let itemID = service.sourceServiceItemId else { return PriceChoice.none }
    let options = catalog.activeService(itemID)?.priceOptions ?? []
    if let current = options.first(where: { $0.id == service.sourceServicePriceOptionId }) {
        return current.id
    }
    let legacy = options.filter { $0.durationMinutes == service.durationMinutes }
    if service.sourceServicePriceOptionId == nil, legacy.count == 1, legacy[0].priceCents == service.amountCents {
        return legacy[0].id
    }
    return PriceChoice.saved
}
