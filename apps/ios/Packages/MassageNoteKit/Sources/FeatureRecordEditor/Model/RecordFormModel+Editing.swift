import Foundation
import MNCore
import MNModels

// Field changes that move other fields, ported from apps/web/app/record-editor.tsx (`changeStartAt`,
// `changeServiceDuration`, `chooseService`, `restoreSavedServicePrice`, `chooseServicePrice`, the add-on and
// discount handlers). The end time follows the service and add-on minutes on the start's date.

extension RecordFormModel {
    /// The enabled catalog service of the current choice.
    var selectedCatalogService: ServiceItem? {
        store.catalog.activeService(draft.serviceChoice.itemID)
    }

    /// The catalog price option of the current price choice.
    var selectedOption: ServicePriceOption? {
        selectedCatalogService?.priceOptions.first { $0.id == draft.priceChoice }
    }

    /// The saved price choice when the saved option is no longer offered (`历史档位`).
    var historicalPriceChoice: String? {
        guard let itemID = baseline.record.serviceSnapshot?.sourceServiceItemId, itemID == draft.serviceChoice.itemID,
              !(selectedCatalogService?.priceOptions.contains { $0.id == baseline.savedPriceChoice } ?? false)
        else { return nil }
        return baseline.savedPriceChoice
    }

    /// 不算排工 as shown: the user's choice, else the record's flag, else the store's rule for highlighted records.
    var isDispatchExcluded: Bool {
        if let choice = draft.dispatchExclusionOverride { return choice.isExcluded }
        return record.isDispatchExcluded || (store.excludeHighlightedFromDispatch && draft.isHighlighted
            && (isNew || !record.isHighlighted))
    }

    func toggleDispatchExcluded() {
        draft.dispatchExclusionOverride = DispatchChoice(excluded: !isDispatchExcluded)
    }

    // MARK: - Time and duration

    /// The service and add-on minutes; a blank or invalid service duration counts as the last valid one.
    func configuredDuration(serviceDuration: String? = nil, addons: [AddonDraft]? = nil) -> Int {
        (serviceDurationValue(serviceDuration ?? draft.serviceDuration) ?? lastValidServiceDuration)
            + (addons ?? draft.addons).reduce(0) { $0 + addonDurationValue($1) }
    }

    /// A new start time on the same date; the end follows when there is a duration.
    func changeStart(_ time: ClockTime) {
        draft.start = LocalDateTime(date: draft.start.date, time: time)
        let minutes = configuredDuration()
        if minutes > 0 { moveEnd(minutes: minutes) }
    }

    func changeServiceDuration(_ value: String) {
        draft.serviceDuration = value
        guard let duration = serviceDurationValue(value) else { return }
        lastValidServiceDuration = duration
        moveEnd(minutes: configuredDuration(serviceDuration: value))
    }

    private func moveEnd(minutes: Int) {
        if let end = try? StoreTime.sameDayRecordTimeAfterDuration(draft.start, durationMinutes: minutes, timeZone: store.timeZone) {
            draft.end = end
        }
    }

    // MARK: - Service

    func chooseService(_ choice: ServiceChoice) {
        draft.serviceChoice = choice
        draft.priceChoice = PriceChoice.none
        switch choice {
        case .unassigned:
            draft.serviceName = ""
            draft.serviceShortName = ""
            draft.serviceAmount = nil
            draft.serviceCommission = ""
            return
        case .custom:
            return
        case let .catalog(itemID):
            if baseline.record.serviceSnapshot?.sourceServiceItemId == itemID,
               !(store.catalog.activeService(itemID)?.priceOptions.contains { $0.id == baseline.savedPriceChoice } ?? false) {
                restoreSavedServicePrice()
                return
            }
            guard let item = store.catalog.serviceItems.first(where: { $0.id == itemID }) else { return }
            let currentDuration = Int(draft.serviceDuration.trimmingCharacters(in: .whitespaces))
            let option = defaultServicePriceOption(item.priceOptions, currentDuration: currentDuration)
            draft.serviceName = item.fullName
            draft.serviceShortName = item.shortName
            draft.priceChoice = option?.id ?? PriceChoice.none
            draft.serviceAmount = option?.priceCents
            if let option, option.durationMinutes != currentDuration {
                changeServiceDuration(String(option.durationMinutes))
            }
        }
    }

    func restoreSavedServicePrice() {
        guard let service = baseline.record.serviceSnapshot else { return }
        draft.priceChoice = baseline.savedPriceChoice
        draft.serviceName = service.name
        draft.serviceShortName = service.shortName
        draft.serviceAmount = service.amountCents
        if service.durationMinutes != Int(draft.serviceDuration.trimmingCharacters(in: .whitespaces)) {
            changeServiceDuration(String(service.durationMinutes))
        }
    }

    /// The custom service's names, cut at the server's limits.
    func renameService(_ name: String) {
        draft.serviceName = name.limited(toUTF16: nameLimit)
    }

    func renameServiceShort(_ name: String) {
        draft.serviceShortName = name.limited(toUTF16: shortNameLimit)
    }

    func chooseServicePrice(_ choice: String) {
        if choice == historicalPriceChoice {
            restoreSavedServicePrice()
            return
        }
        guard let option = selectedCatalogService?.priceOptions.first(where: { $0.id == choice })
            ?? store.catalog.serviceItems.first(where: { $0.id == draft.serviceChoice.itemID })?.priceOptions
            .first(where: { $0.id == choice })
        else { return }
        draft.priceChoice = option.id
        if option.durationMinutes != Int(draft.serviceDuration.trimmingCharacters(in: .whitespaces)) {
            changeServiceDuration(String(option.durationMinutes))
        }
        draft.serviceAmount = option.priceCents
    }

    // MARK: - Add-ons

    func addAddon() {
        let key = uuid().uuidString
        let addon = store.catalog.activeAddons.first.map { addonFromItem($0, key: key) }
            ?? AddonDraft(
                key: key,
                sourceItemID: customItemID,
                name: "",
                shortName: "",
                amount: nil,
                durationMinutes: "",
                commissionPercent: "",
            )
        setAddons(draft.addons + [addon])
    }

    func removeAddon(_ key: String) {
        setAddons(draft.addons.filter { $0.key != key })
    }

    /// Picks a catalog add-on (`sourceItemID`) or `customItemID` for a line.
    func selectAddon(_ key: String, sourceItemID: String) {
        guard let index = draft.addons.firstIndex(where: { $0.key == key }) else { return }
        var addons = draft.addons
        if sourceItemID == customItemID {
            addons[index] = AddonDraft(
                key: key, sourceItemID: customItemID, name: "", shortName: "", amount: nil, durationMinutes: "", commissionPercent: "",
            )
        } else if let item = store.catalog.addonItems.first(where: { $0.id == sourceItemID }) {
            addons[index] = addonFromItem(item, key: key)
        } else {
            return
        }
        setAddons(addons)
    }

    func changeAddonDuration(_ key: String, _ minutes: String) {
        setAddons(draft.addons.map { item in
            var item = item
            if item.key == key { item.durationMinutes = minutes }
            return item
        })
    }

    /// Changes a line without moving the end time (name, amount, commission).
    func updateAddon(_ key: String, _ change: (inout AddonDraft) -> Void) {
        guard let index = draft.addons.firstIndex(where: { $0.key == key }) else { return }
        change(&draft.addons[index])
    }

    /// A custom add-on's name; its short name follows, as on the web. Both are cut at the server's limits.
    func renameCustomAddon(_ key: String, _ name: String) {
        updateAddon(key) { item in
            item.name = name.limited(toUTF16: nameLimit)
            item.shortName = name.limited(toUTF16: shortNameLimit)
        }
    }

    private func setAddons(_ addons: [AddonDraft]) {
        draft.addons = addons
        moveEnd(minutes: configuredDuration(addons: addons))
    }

    // MARK: - Discounts

    func addDiscount() {
        let key = uuid().uuidString
        let discount = store.catalog.activeDiscounts.first.map { discountFromItem($0, key: key) }
            ?? DiscountDraft(key: key, sourceItemID: customItemID, name: customDiscountName, amount: "0")
        draft.discounts.append(discount)
    }

    func removeDiscount(_ key: String) {
        draft.discounts.removeAll { $0.key == key }
    }

    func selectDiscount(_ key: String, sourceItemID: String) {
        guard let index = draft.discounts.firstIndex(where: { $0.key == key }) else { return }
        if sourceItemID == customItemID {
            draft.discounts[index].sourceItemID = customItemID
            draft.discounts[index].name = customDiscountName
            draft.discounts[index].amount = "0"
        } else if let item = store.catalog.discountItems.first(where: { $0.id == sourceItemID }) {
            draft.discounts[index] = discountFromItem(item, key: key)
        }
    }

    func updateDiscount(_ key: String, _ change: (inout DiscountDraft) -> Void) {
        guard let index = draft.discounts.firstIndex(where: { $0.key == key }) else { return }
        change(&draft.discounts[index])
    }

    func renameCustomDiscount(_ key: String, _ name: String) {
        updateDiscount(key) { $0.name = name.limited(toUTF16: nameLimit) }
    }

    /// Stops this record's automatic discounts (`移除自动折扣`); `restoreAutomaticDiscount` brings them back.
    func removeAutomaticDiscount() {
        draft.automaticDiscountSuppressed = true
    }

    func restoreAutomaticDiscount() {
        draft.automaticDiscountSuppressed = false
    }

    /// The note, cut at the server's 2,000 characters.
    func setNote(_ note: String) {
        draft.note = note.limited(toUTF16: 2000)
    }
}

/// The contract's limits for a custom item (`namedAmountFields` in packages/contracts/src/work-record.ts).
private let nameLimit = 120
private let shortNameLimit = 30

/// The name a new custom discount line starts with. It is data sent to the server, the same text the web sends.
let customDiscountName = "自定义折扣" // i18n-ignore
