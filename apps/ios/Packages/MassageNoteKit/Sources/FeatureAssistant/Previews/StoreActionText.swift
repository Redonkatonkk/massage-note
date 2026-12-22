import Foundation
import MNCore
import MNModels
import MNStrings

/// A store action's values as a person reads them: names for ids, the store's day and `h:mm AM/PM` for instants,
/// dollars, percentages, `是` / `否`. A value of a field this App does not know goes through the same rules by its
/// shape, so nothing is ever printed as JSON.
nonisolated struct StoreActionText {
    let operation: String
    let context: PreviewContext

    // MARK: Values

    func text(_ value: JSONValue, key: String) -> String {
        switch value {
        case .null: nullText(key)
        case let .bool(flag): if flag { tr("是") } else { tr("否") }
        case let .number(number): numberText(number, key: key)
        case let .string(text): stringText(text, key: key)
        case let .array(entries): listText(entries, key: key)
        case let .object(members) where key == "handoffSplit": handoffText(members)
        case let .object(members): line(members)
        }
    }

    /// What clearing a field means.
    private func nullText(_ key: String) -> String {
        switch key {
        case "customerType": tr("未标记")
        case "commissionBps", "defaultCommissionBps": tr("跟随项目/店铺")
        case "fullTimeOrder": tr("自动轮转")
        case "endAt": tr("未填写")
        case "handoffSplit", "payment", "giftCardSerialNumber", "note": tr("无")
        default: tr("未设置")
        }
    }

    private func numberText(_ number: Double, key: String) -> String {
        guard number.isFinite, abs(number) < 1e15, number.rounded() == number else { return PreviewText.number(number) }
        let whole = Int(number)
        if key.hasSuffix("Cents") { return Money.usdPrecise(whole) }
        if key.hasSuffix("Bps") { return Self.percent(whole) }
        if key.hasSuffix("Minutes") { return tr("%d 分钟", whole) }
        switch key {
        case "cashResetWeekday" where (1 ... 7).contains(whole):
            return DateDisplay.weekdayName(whole - 1, chinese: MNStrings.isChinese)
        case "customerCount": return tr("%d 位", whole)
        case "position": return String(whole + 1) // counted from 0 on the wire
        default: return String(whole)
        }
    }

    private func stringText(_ text: String, key: String) -> String {
        if text.isEmpty { return tr("无") }
        if PreviewFields.freeText.contains(key) { return text }
        if let name = enumText(text, key: key) { return name }
        if let name = idText(text, key: key) { return name }
        // Parameters arrive as text, amounts included.
        if ["Cents", "Bps", "Minutes"].contains(where: key.hasSuffix), let whole = Int(text) {
            return numberText(Double(whole), key: key)
        }
        if let instant = WorkRecordPreview.isoInstant(text) { return self.instant(StoreTime.local(instant, in: context.timeZone)) }
        if let local = LocalDateTime(rawValue: text) { return instant(local) }
        if let date = BusinessDate(rawValue: text) { return Self.day(date, today: context.today) }
        if let time = ClockTime(rawValue: text) { return time.display }
        return text
    }

    private func listText(_ entries: [JSONValue], key: String) -> String {
        if entries.isEmpty { return key == "membershipIds" ? tr("全部员工") : tr("无") }
        let texts = entries.map { text($0, key: key) }
        let hasLines = entries.contains { if case .object = $0 { true } else { false } }
        return texts.joined(separator: hasLines ? "\n" : WorkRecordPreview.listSeparator)
    }

    private func instant(_ local: LocalDateTime) -> String {
        Self.day(local.date, today: context.today) + " " + local.time.display
    }

    // MARK: Ids

    /// The name behind an id; nil when the value is not one. An id nobody can name becomes a neutral word, because
    /// a UUID tells the reader nothing.
    private func idText(_ text: String, key: String) -> String? {
        let isUUID = text.wholeMatch(of: #/[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}/#) != nil
        let kind = Self.idKind(key)
        guard isUUID || kind != nil else { return nil }
        let id = text.lowercased()
        let names = context.names
        if let name = names.members[id] ?? names.items[id] ?? names.priceOptions[id] { return name }
        if case let .read(found) = context.references, let name = found[id] { return name }
        switch kind {
        case .member: return context.employee == nil ? tr("未知成员") : tr("同事")
        case .item: return tr("未知项目")
        case .record where context.references == .reading: return tr("正在读取…")
        case .record where context.references == .absentToday: return tr("今天的记录里没有这一条，请在看板核对")
        case .record, nil: return tr("未能识别")
        }
    }

    enum IDKind { case member, item, record }

    static func idKind(_ key: String) -> IDKind? {
        switch key {
        case "membershipId", "employeeMembershipId", "operatorMembershipId", "newOwnerMembershipId", "recipientMembershipId",
             "membershipIds", "fullTimeOrder": .member
        case "serviceItemId", "itemId", "servicePriceOptionId", "items": .item
        case "recordId", "saleId", "id", "settlementId", "deliveryId", "aliasId", "bindingId", "joinRequestId", "rowId", "rowIds": .record
        default: nil
        }
    }

    // MARK: Choices

    /// The words of the App's menus for the contract's fixed values (`values` in `audit-details.tsx`).
    private func enumText(_ value: String, key: String) -> String? {
        switch (key, value) {
        case ("customerType", "NEW"): tr("新客")
        case ("customerType", "RETURNING"): tr("老客")
        case ("role", "OWNER"): tr("店主")
        case ("role", "MANAGER"): tr("经理")
        case ("role", "EMPLOYEE"): tr("员工")
        case ("employmentType", "FULL_TIME"): tr("全职")
        case ("employmentType", "PART_TIME"): tr("兼职")
        case ("type", "SERVICE"), ("itemType", "SERVICE"): tr("主要项目")
        case ("type", "ADDON"), ("itemType", "ADDON"): tr("额外项目")
        case ("type", "DISCOUNT"): tr("折扣")
        case ("kind", "ONCE"): tr("一次性")
        case ("kind", "RECURRING"): tr("周期支出")
        case ("cashSettlementCycle", "WEEKLY"): tr("按周结")
        case ("cashSettlementCycle", "MONTHLY"): tr("按月结")
        case ("closingImageLocale", "zh_CN"), ("closingDefaultLocale", "zh_CN"): tr("简体中文")
        case ("closingImageLocale", "en_US"), ("closingDefaultLocale", "en_US"): "English"
        default: ruleText(value, key: key) ?? payText(value, key: key)
        }
    }

    private func ruleText(_ value: String, key: String) -> String? {
        switch (key, value) {
        case ("dispatchRuleId", "FULL_TIME_PART_TIME_ROTATION"): tr("全职／兼职轮转")
        case ("dispatchRuleId", "FIRST_TO_LAST_ROTATION"): tr("首位轮到队尾")
        case ("cashTiming", "DAILY"): tr("当天日结")
        case ("cashTiming", "PERIOD"): tr("随工资周期发")
        case ("cashTiming", "DIRECT"): tr("当场给员工")
        default: nil
        }
    }

    private func payText(_ value: String, key: String) -> String? {
        switch (key, value) {
        case ("amountType", "SERVICE"): tr("仅大费")
        case ("amountType", "TIP"): tr("仅小费")
        case ("amountType", "ALL"): tr("大费＋小费")
        case ("paymentScope", "ALL"), ("paymentMethod", "ALL"), ("highlightFilter", "ALL"): tr("全部")
        case ("highlightFilter", "ONLY_HIGHLIGHTED"): tr("仅高光")
        case ("highlightFilter", "EXCLUDE_HIGHLIGHTED"): tr("排除高光")
        case ("paymentScope", "CASH"), ("paymentMethod", "CASH"), ("payoutChannel", "CASH"): tr("现金")
        case ("paymentScope", "NON_CASH"), ("paymentMethod", "NON_CASH"): tr("刷卡＋礼物卡")
        case ("payoutChannel", "CHECK"), ("paymentMethod", "CHECK"): tr("支票")
        case ("paymentMethod", "CARD"): tr("刷卡")
        case ("paymentMethod", "ZELLE"): "Zelle"
        case ("paymentMethod", "OTHER"): tr("其他")
        default: nil
        }
    }

    // MARK: Objects

    /// An object on one line, its name first: `热石 · 15 分钟 · $10.00`. Parts without a well-known meaning carry
    /// their label.
    func line(_ members: [String: JSONValue]) -> String {
        var rest = members.filter { !PreviewFields.hidden.contains($0.key) && $0.value != .null }
        var parts: [String] = []
        let names = ["fullName", "name", "shortName"].compactMap { rest.removeValue(forKey: $0)?.stringValue }.filter { !$0.isEmpty }
        if let name = names.first {
            if let short = names.last, short != name { parts.append(tr("%@（%@）", name, short)) } else { parts.append(name) }
        }
        // A percentage discount has no amount of its own.
        if rest["rateBps"] != nil, rest["amountCents"] == .number(0) { rest["amountCents"] = nil }
        for key in Self.plainParts {
            if let value = rest.removeValue(forKey: key) { parts.append(text(value, key: key)) }
        }
        parts += PreviewFields.sorted(rest.keys).compactMap { key in
            rest[key].map { labelled(PreviewFields.label(key, operation: operation), inline($0, key: key)) }
        }
        return parts.isEmpty ? tr("无") : parts.joined(separator: " · ")
    }

    /// `Anna Chen · $20.00`: who receives a `接手分成`, by name on an employee's card too, and how much. An id without a name
    /// is `未知成员`, not `同事`: the reader has to notice that the card cannot say who gets the money.
    private func handoffText(_ split: [String: JSONValue]) -> String {
        var rest = split
        guard let id = rest.removeValue(forKey: "recipientMembershipId")?.stringValue else { return line(split) }
        return [context.names.recipients[id.lowercased()] ?? tr("未知成员"), line(rest)].joined(separator: " · ")
    }

    private static let plainParts = [
        "membershipId", "recipientMembershipId", "id", "durationMinutes", "priceCents", "amountCents", "rateBps", "priceOptionLabel",
    ]

    /// A value inside a line, its own lines joined.
    private func inline(_ value: JSONValue, key: String) -> String {
        text(value, key: key).replacingOccurrences(of: "\n", with: WorkRecordPreview.listSeparator)
    }

    /// `标签：值` / `Label: value`.
    func labelled(_ label: String, _ value: String) -> String {
        label + (MNStrings.isChinese ? "：" : ": ") + value
    }

    // MARK: Formats

    /// `12月18日 周五`; another year is written out (`2025年12月18日 周四`), because a wrong year is a mistake the
    /// reader must be able to see.
    static func day(_ date: BusinessDate, today: BusinessDate) -> String {
        if date.year == today.year { return DateDisplay.day(date, chinese: MNStrings.isChinese) }
        let style = Date.FormatStyle(locale: MNStrings.locale, calendar: utcCalendar, timeZone: utcCalendar.timeZone)
        return date.utcMidnight.formatted(style.year().month(.abbreviated).day().weekday(.abbreviated))
    }

    /// Basis points as a percentage in whole numbers: `6000` → `60%`, `6250` → `62.5%`, `825` → `8.25%`.
    static func percent(_ basisPoints: Int) -> String {
        let magnitude = basisPoints.magnitude
        let (whole, fraction) = (magnitude / 100, magnitude % 100)
        let sign = basisPoints < 0 ? "-" : ""
        if fraction == 0 { return "\(sign)\(whole)%" }
        if fraction % 10 == 0 { return "\(sign)\(whole).\(fraction / 10)%" }
        return "\(sign)\(whole).\(fraction < 10 ? "0" : "")\(fraction)%"
    }

    private static let utcCalendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()
}
