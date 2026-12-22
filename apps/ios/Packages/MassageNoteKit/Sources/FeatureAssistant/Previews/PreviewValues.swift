import Foundation
import MNCore
import MNModels
import MNStrings

/// How the web prints the `unknown` values of a preview: JavaScript's `String(value)` and `JSON.stringify(value)`.
/// Object keys come out sorted because a decoded `[String: JSONValue]` no longer has the server's order.
nonisolated enum PreviewText {
    /// JavaScript `String(value)`.
    static func string(_ value: JSONValue) -> String {
        switch value {
        case .null: "null"
        case let .bool(flag): flag ? "true" : "false"
        case let .number(number): self.number(number)
        case let .string(text): text
        case let .array(items): items.map { $0 == .null ? "" : string($0) }.joined(separator: ",")
        case .object: "[object Object]"
        }
    }

    /// JavaScript `JSON.stringify(value)`.
    static func json(_ value: JSONValue) -> String {
        switch value {
        case .null: "null"
        case let .bool(flag): flag ? "true" : "false"
        case let .number(number): number.isFinite ? self.number(number) : "null"
        case let .string(text): quoted(text)
        case let .array(items): "[" + items.map(json).joined(separator: ",") + "]"
        case let .object(members):
            "{" + members.keys.sorted().map { key in quoted(key) + ":" + json(members[key] ?? .null) }.joined(separator: ",") + "}"
        }
    }

    /// JavaScript `Number#toString` for the values JSON carries: whole numbers without a decimal point.
    static func number(_ number: Double) -> String {
        if number.rounded() == number, abs(number) < 1e15 { return String(Int64(number)) }
        return String(number)
    }

    /// Whole cents of a JSON number (amounts are integers on the wire).
    static func cents(_ number: Double) -> Cents {
        Cents(number.rounded())
    }

    private static func quoted(_ text: String) -> String {
        var result = "\""
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\"": result += "\\\""
            case "\\": result += "\\\\"
            case "\n": result += "\\n"
            case "\r": result += "\\r"
            case "\t": result += "\\t"
            case "\u{08}": result += "\\b"
            case "\u{0C}": result += "\\f"
            default:
                if scalar.value < 0x20 {
                    result += String(format: "\\u%04x", scalar.value)
                } else {
                    result.unicodeScalars.append(scalar)
                }
            }
        }
        return result + "\""
    }
}

/// The rows of an older work-record preview (`target` / `after`), ported from `apps/web/lib/ai-preview.ts`.
/// Times use the App's formats (tech spec 11.5), not the web's `zh-CN` 24-hour clock.
nonisolated enum WorkRecordPreview {
    /// `previewValue`: an empty value is `—`, objects are JSON, the rest is their text.
    static func value(_ value: JSONValue?) -> String {
        switch value {
        case nil, .null, .string(""): "—"
        case let .some(value):
            switch value {
            case .array, .object: PreviewText.json(value)
            default: PreviewText.string(value)
            }
        }
    }

    /// `previewTime`: an ISO time as the store's date and `h:mm AM/PM`; text that is not a time stays as it is.
    static func time(_ value: JSONValue?, timeZone: TimeZone) -> String {
        guard case let .string(text) = value else { return self.value(value) }
        guard let instant = isoInstant(text) else { return text }
        let local = StoreTime.local(instant, in: timeZone)
        return DateDisplay.day(local.date, chinese: MNStrings.isChinese) + " " + local.time.display
    }

    /// `previewPayment`: the non-zero service and tip parts, or `大费 $0.00` / `小费 $0.00` for a group without any.
    static func payment(_ value: JSONValue?) -> String {
        let members: [String: JSONValue]
        switch value {
        case let .object(object): members = object
        case .array: members = [:]
        default: return self.value(value)
        }
        func cents(_ key: String) -> Cents {
            if case let .number(number) = members[key] { return PreviewText.cents(number) }
            return 0
        }
        let groups: [(empty: String, parts: [(key: String, label: String)])] = [
            (tr("大费"), [("cashServiceCents", tr("现金大费")), ("cardServiceCents", tr("刷卡大费")), ("giftCardServiceCents", tr("礼物卡大费"))]),
            (tr("小费"), [("cashTipCents", tr("现金小费")), ("cardTipCents", tr("刷卡小费")), ("giftCardTipCents", tr("礼物卡小费"))]),
        ]
        var result: [String] = []
        for group in groups {
            let nonzero = group.parts.filter { cents($0.key) != 0 }
            if nonzero.isEmpty {
                result.append(group.empty + " " + Money.usdPrecise(0))
            } else {
                result += nonzero.map { $0.label + " " + Money.usdPrecise(cents($0.key)) }
            }
        }
        return result.joined(separator: listSeparator)
    }

    /// `previewItems`: add-ons or discounts as `name $amount`, `无` for an empty list.
    static func items(_ value: JSONValue?) -> String {
        guard case let .array(entries) = value else { return self.value(value) }
        if entries.isEmpty { return tr("无") }
        return entries.map { entry in
            let item: [String: JSONValue]
            switch entry {
            case let .object(members): item = members
            case .array: item = [:] // a JavaScript array is an object without `name`
            default: return self.value(entry)
            }
            var amount = ""
            if case let .number(number) = item["amountCents"] { amount = " " + Money.usdPrecise(PreviewText.cents(number)) }
            let name = coalesce(item["name"], item["shortName"], .string(tr("项目"))) ?? .null
            return PreviewText.string(name) + amount
        }.joined(separator: listSeparator)
    }

    /// `aiPreviewRows`: label and text of each row the preview has. The server took the records of an `employee`'s previews
    /// from their own, but whom a new record is for may be a coworker.
    static func rows(_ preview: AssistantPreview, timeZone: TimeZone, employee: PreviewEmployee? = nil) -> [PreviewRow] {
        let after = preview.after
        let target = preview.target
        func changed(_ key: String) -> JSONValue? {
            after?[key] ?? target?[key]
        }
        var person = coalesce(after?["employee"], target?["employeeDisplayName"], target?["employee"]?["displayName"])
        if let employee, let id = changed("employeeMembershipId")?.stringValue, employee.isCoworker(id) { person = .string(tr("同事")) }
        var amount: JSONValue?
        if case let .number(number) = after?["amountCents"] { amount = .string(Money.usdPrecise(PreviewText.cents(number))) }
        let rows: [(String, JSONValue?)] = [
            (tr("员工"), person),
            (tr("项目"), coalesce(after?["service"], target?["serviceSnapshot"]?["name"])),
            (tr("价格档"), after?["priceOption"]),
            (tr("开始时间"), .string(time(changed("startAt"), timeZone: timeZone))),
            (tr("结束时间"), .string(time(changed("endAt"), timeZone: timeZone))),
            (tr("项目金额"), amount),
            (tr("额外项目"), after?["addons"].map { .string(items($0)) }),
            (tr("折扣"), after?["discounts"].map { .string(items($0)) }),
            (tr("付款"), after?["payment"].map { .string(payment($0)) }),
            (tr("备注"), after?["note"]),
            (tr("删除原因"), after?["reason"]),
        ]
        return rows.compactMap { label, value in value.map { PreviewRow(label: label, value: self.value($0)) } }
    }

    /// `、` in Chinese, `, ` in English.
    static var listSeparator: String {
        MNStrings.isChinese ? "、" : ", "
    }

    /// JavaScript `a ?? b ?? c`: the first value that is neither missing nor null, else the last one as it is.
    static func coalesce(_ values: JSONValue?...) -> JSONValue? {
        for value in values.dropLast() {
            if let value, value != .null { return value }
        }
        guard let last = values.last else { return nil }
        return last
    }

    /// `new Date(text)` for an ISO time with a zone. The seconds are optional and the zone may be an offset
    /// (`2026-12-18T18:30-05:00`): the assistant writes times itself, in every form the contract accepts.
    static func isoInstant(_ text: String) -> Date? {
        let pattern = #/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}(?:\.\d+)?))?(?:Z|([+-])(\d{2}):?(\d{2}))/#
        guard let match = text.wholeMatch(of: pattern), let date = BusinessDate(rawValue: String(match.1)),
              let time = ClockTime(rawValue: String(match.2))
        else { return nil }
        let seconds = match.3.flatMap { Double($0) } ?? 0
        let offsetMinutes = (match.5.flatMap { Int($0) } ?? 0) * 60 + (match.6.flatMap { Int($0) } ?? 0)
        let offset = Double(match.4 == "-" ? -offsetMinutes : offsetMinutes) * 60
        return date.utcMidnight.addingTimeInterval(Double(time.minutesSinceMidnight) * 60 + seconds - offset)
    }
}

/// One label and value line of a preview card.
nonisolated struct PreviewRow: Equatable, Hashable, Sendable {
    var label: String
    var value: String
}
