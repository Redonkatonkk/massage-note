import Foundation
import MNCore
import MNModels
import MNStrings

// The record editor's form values and helpers. Ported from apps/web/lib/record-editor-draft.ts and the state of
// apps/web/app/record-editor.tsx. Amount fields hold `Cents?` (the App's `MoneyField` only accepts valid
// amounts); the other fields hold text, as on the web.

/// A problem found before anything is sent (the web's `throw new Error(…)`), already translated.
struct RecordFormError: Error, Equatable {
    let message: String

    init(_ message: String) {
        self.message = message
    }
}

/// Which main service the form has (the web's select values `__unassigned__`, `__custom__` or an item id).
enum ServiceChoice: Hashable {
    /// No service yet: a record with only a duration (`暂不选择项目`).
    case unassigned
    /// A service typed by hand (`自定义项目`).
    case custom
    /// A catalog service.
    case catalog(String)

    var itemID: String? {
        if case let .catalog(id) = self { return id }
        return nil
    }
}

/// The web's price-option choice values besides an option id.
enum PriceChoice {
    /// Nothing chosen.
    static let none = ""
    /// The saved price, whose option no longer exists in the catalog (`__saved__`, `历史档位`).
    static let saved = "__saved__"
}

/// The `sourceItemId` of a custom add-on or discount line.
let customItemID = "__custom__"

/// One add-on line (web `AddonDraft`). `key` identifies the line on screen; the signature compares the rest.
struct AddonDraft: Identifiable, Equatable {
    var key: String
    var sourceItemID: String
    var name: String
    var shortName: String
    var amount: Cents?
    var durationMinutes: String
    var commissionPercent: String

    var id: String { key }
    var isCustom: Bool { sourceItemID == customItemID }

    /// Everything but `key` (the web's `JSON.stringify` signature without keys).
    var signature: [String] {
        [sourceItemID, name, shortName, Money.inputText(amount), durationMinutes, commissionPercent]
    }
}

/// One discount line (web `DiscountDraft`); `amount` is `10` (dollars) or `10%`.
struct DiscountDraft: Identifiable, Equatable {
    var key: String
    var sourceItemID: String
    var name: String
    var amount: String

    var id: String { key }
    var isCustom: Bool { sourceItemID == customItemID }
    var signature: [String] { [sourceItemID, name, amount] }
}

/// The user's own choice of 不算排工 (the web's `dispatchExclusionOverride: boolean | null`, minus the null).
enum DispatchChoice: Equatable {
    /// 不算排工 on: the record does not count for dispatch.
    case excluded
    /// 不算排工 off: the record counts.
    case counted

    init(excluded: Bool) {
        self = excluded ? .excluded : .counted
    }

    var isExcluded: Bool { self == .excluded }
}

/// Everything the user can change in the editor. Equal drafts mean "no unsaved change".
struct RecordDraft: Equatable {
    var employeeID: String
    var start: LocalDateTime
    var end: LocalDateTime?
    var serviceChoice: ServiceChoice
    var priceChoice: String
    var serviceName: String
    var serviceShortName: String
    var serviceDuration: String
    var serviceAmount: Cents?
    var serviceCommission: String
    var addons: [AddonDraft]
    var discounts: [DiscountDraft]
    var automaticDiscountSuppressed: Bool
    var isHighlighted: Bool
    /// The user's choice of 不算排工; nil follows the record and the store setting.
    var dispatchExclusionOverride: DispatchChoice?
    var cashService: Cents?
    var cardService: Cents?
    var usesGiftCard: Bool
    var giftCardSerialNumber: String
    var giftCardService: Cents?
    var giftCardTip: Cents?
    var cashTip: Cents?
    var cardTip: Cents?
    var usesHandoff: Bool
    var handoffRecipient: String
    var handoffAmount: Cents?
    var customerType: WorkRecordCustomerType?
    var note: String
}

/// A service duration typed in minutes: a whole number from 1 to 720, else nil (web `serviceDurationValue`).
func serviceDurationValue(_ value: String) -> Int? {
    wholeMinutes(value, in: 1 ... 720)
}

/// An add-on's extra minutes: a whole number from 0 to 720, else 0 (web `addonDurationValue`).
func addonDurationValue(_ item: AddonDraft) -> Int {
    wholeMinutes(item.durationMinutes, in: 0 ... 720) ?? 0
}

/// The ASCII digits of typed minutes; the number pad can still paste other text.
func digitsOnly(_ text: String) -> String {
    String(text.filter { ("0" ... "9").contains($0) })
}

/// JavaScript `Number(value)` for a duration field: trimmed, a whole number in `range`.
private func wholeMinutes(_ value: String, in range: ClosedRange<Int>) -> Int? {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let number = Double(trimmed), number.rounded() == number,
          number >= Double(range.lowerBound), number <= Double(range.upperBound)
    else { return nil }
    return Int(number)
}

/// A commission typed as a percent with at most two decimals, as basis points (web `percentToBps`):
/// `60` → 6000, `12.5` → 1250. `label` names the field in the error.
func percentToBps(_ value: String, label: String) throws(RecordFormError) -> Int {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let match = trimmed.wholeMatch(of: /([0-9]+)(?:\.([0-9]{0,2}))?/) else {
        throw RecordFormError(tr("%@必须是 0 到 100 之间的数字", label))
    }
    let fraction = String(match.output.2 ?? "")
    let padded = fraction + String(repeating: "0", count: 2 - fraction.count)
    guard let whole = Int(match.output.1), let hundredths = Int(padded), whole <= 100 else {
        throw RecordFormError(tr("%@不能超过 100%%", label))
    }
    let result = whole * 100 + hundredths
    guard result <= 10000 else { throw RecordFormError(tr("%@不能超过 100%%", label)) }
    return result
}

/// Basis points as the editor shows a percent: `6000` → `60.00` (the web's `(bps / 100).toFixed(2)`).
func percentText(basisPoints: Int) -> String {
    let fraction = basisPoints.magnitude % 100
    return (basisPoints < 0 ? "-" : "") + String(basisPoints.magnitude / 100) + "." + (fraction < 10 ? "0" : "")
        + String(fraction)
}

/// A discount's input text: `Money.inputText` for an amount, `12.5%` for a rate (web `${rateBps / 100}%`).
func discountText(amountCents: Cents, rateBps: Int?) -> String {
    guard let rateBps else { return Money.inputText(amountCents) }
    return Money.inputText(rateBps) + "%"
}

/// A new add-on line from the catalog (web `addonFromItem`).
func addonFromItem(_ item: AddonItem, key: String) -> AddonDraft {
    AddonDraft(
        key: key,
        sourceItemID: item.id,
        name: item.name,
        shortName: item.shortName,
        amount: item.amountCents,
        durationMinutes: item.durationMinutes.map(String.init) ?? "",
        commissionPercent: "",
    )
}

/// A new discount line from the catalog (web `discountFromItem`).
func discountFromItem(_ item: DiscountItem, key: String) -> DiscountDraft {
    DiscountDraft(
        key: key,
        sourceItemID: item.id,
        name: item.name,
        amount: discountText(amountCents: item.amountCents, rateBps: item.rateBps),
    )
}

/// The message for a discount field that `parseDiscountInput` rejects (web `discount.ts` wording).
func discountProblem(_ text: String) -> String? {
    do {
        _ = try parseDiscountInput(text)
        return nil
    } catch {
        return discountMessage(error)
    }
}

func discountMessage(_ error: DiscountInputError) -> String {
    switch error {
    case .invalidFormat: tr("折扣请输入非负金额或 0–100% 的百分比，最多两位小数")
    case .outOfRange: tr("折扣金额超出范围或百分比超过 100%")
    }
}

/// A required amount (web `cents(value, label)`); the App's amount fields only hold valid amounts, so only a
/// blank field fails.
func requiredCents(_ value: Cents?, label: String) throws(RecordFormError) -> Cents {
    guard let value else { throw RecordFormError(tr("%@必须是非负金额，最多保留两位小数", label)) }
    return value
}

/// A store-local time as an instant; a time skipped by a daylight-saving change cannot be saved.
func storeInstant(_ local: LocalDateTime, in timeZone: TimeZone) throws(RecordFormError) -> Date {
    do {
        return try StoreTime.instant(local, in: timeZone)
    } catch {
        throw RecordFormError(tr("该日期时间不存在，请检查日期或夏令时切换时间"))
    }
}

/// The message of a start and end that cannot be saved together (web `recordTimeError`).
func recordTimeMessage(_ problem: RecordTimeProblem) -> String {
    switch problem {
    case .missingStart: tr("请选择有效的开始时间")
    case .differentDays: tr("开始和结束时间必须在同一天，请调整开始时间或项目时长")
    case .endBeforeStart: tr("结束时间不能早于开始时间，请调整开始时间或项目时长")
    }
}
