import Foundation
import MNCore
import MNModels
import MNStrings

/// The rows of a store action's confirm card: every field of the command that will run, one line each, so the
/// reader can check who, when, what and how much. The web's `StoreChangeCard` prints the raw command instead.
nonisolated struct StoreActionRows {
    private let operation: String
    private let context: PreviewContext
    private let text: StoreActionText
    private var fields: [String: JSONValue]
    /// The server's text of each price option it pinned (`足疗 · 60 分钟 · $50.00`).
    private var priceOptions: [String]

    init(operation: String, payload: AssistantPreview.Payload, context: PreviewContext) {
        self.operation = operation
        self.context = context
        text = StoreActionText(operation: operation, context: context)
        // `{ ...params, ...data }`, as the web shows them.
        fields = payload.params.mapValues(JSONValue.string).merging(payload.data) { _, data in data }
        priceOptions = payload.priceOptions ?? []
        unwrapGroups()
        describePayment()
        describeRepetition()
        describePriceOption()
        dropNoise()
    }

    var rows: [PreviewRow] {
        PreviewFields.sorted(fields.keys).flatMap { key in fields[key].map { rows(key, $0) } ?? [] }
    }

    // MARK: Shaping the command

    /// The parts of a command that are only wrapped for the server: a new record with its details and its payment, an
    /// expense's rule, the text message settings.
    private mutating func unwrapGroups() {
        unwrap("create")
        if case let .object(details) = fields["details"] {
            // The details replace the service the record starts with, whole.
            let replaces = { (key: String) in (details[key] ?? .null) != .null }
            if replaces("serviceItemId") || replaces("customService") {
                // The server writes one text per service of the command, that of `create` first and that of `details` last,
                // and one text when both are the same. A custom service has none.
                priceOptions = replaces("serviceItemId") ? Array(priceOptions.suffix(1)) : []
                for key in Self.serviceFields { fields[key] = nil }
            }
            unwrap("details")
        }
        unwrap("rule")
        if case var .object(settings) = fields["dispatchSms"] {
            settings["dispatchSmsEnabled"] = settings.removeValue(forKey: "enabled")
            fields["dispatchSms"] = .object(settings)
            unwrap("dispatchSms")
        }
    }

    private static let serviceFields = ["serviceItemId", "servicePriceOptionId", "serviceDurationMinutes", "customService"]

    private mutating func unwrap(_ key: String) {
        guard case let .object(members) = fields[key] else { return }
        fields[key] = nil
        fields.merge(members) { _, inner in inner }
    }

    /// A payment is saved whole: an amount that is not in it is saved as zero, which the card must say. Each part that
    /// was paid is a row, and a group without any is `大费 $0.00` or `小费 $0.00` (`previewPayment` in
    /// `apps/web/lib/ai-preview.ts`).
    private mutating func describePayment() {
        if case .object = fields["payment"] { unwrap("payment") } else if operation != "work_confirm_payment" { return }
        let groups = [
            (none: PreviewFields.noServiceCents, parts: ["cashServiceCents", "cardServiceCents", "giftCardServiceCents"]),
            (none: PreviewFields.noTipCents, parts: ["cashTipCents", "cardTipCents", "giftCardTipCents"]),
        ]
        for group in groups {
            for key in group.parts where [nil, .null, .number(0)].contains(fields[key]) { fields[key] = nil }
            if group.parts.allSatisfy({ fields[$0] == nil }) { fields[group.none] = .number(0) }
        }
        if [.null, .string("")].contains(fields["giftCardSerialNumber"]) { fields["giftCardSerialNumber"] = nil }
    }

    /// `unit` and `interval` are one thing to a reader: `每月`, `每 2 个月`.
    private mutating func describeRepetition() {
        guard case let .number(interval) = fields["interval"], let unit = fields["unit"]?.stringValue else { return }
        let count = Int(interval)
        switch unit {
        case "DAY": fields["cycle"] = .string(count == 1 ? tr("每天") : tr("每 %d 天", count))
        case "MONTH": fields["cycle"] = .string(count == 1 ? tr("每月") : tr("每 %d 个月", count))
        default: return
        }
        fields["unit"] = nil
        fields["interval"] = nil
    }

    /// The server's text of the pinned price option (duration and price) stands for its id and the duration. The catalog
    /// names the option only without that text: it may be older than the command, and a changed price has a new id.
    private mutating func describePriceOption() {
        if !priceOptions.isEmpty {
            fields["servicePriceOptionId"] = nil
            fields["serviceDurationMinutes"] = nil
            fields["servicePriceOptions"] = .string(priceOptions.map(Self.localized).joined(separator: " / "))
        } else if let id = fields["servicePriceOptionId"]?.stringValue, let name = context.names.priceOptions[id.lowercased()] {
            fields["servicePriceOptionId"] = nil
            fields["serviceDurationMinutes"] = nil
            fields["servicePriceOptions"] = .string(name)
        }
    }

    /// The server writes a price option in Chinese (`足疗 · 60 分钟 $50.00`).
    private static func localized(_ option: String) -> String {
        guard !MNStrings.isChinese else { return option }
        return option.components(separatedBy: " · ").map { part in
            guard let match = part.wholeMatch(of: #/([0-9]+) 分钟(.*)/#), let minutes = Int(match.1) else {
                return MNStrings.catalogName(part)
            }
            return tr("%d 分钟", minutes) + match.2
        }.joined(separator: " · ")
    }

    private mutating func dropNoise() {
        fields = fields.filter { !PreviewFields.hidden.contains($0.key) }
        // Settling cash sends the member's setting along only to notice that it changed in between.
        if operation.hasPrefix("cash_") { fields["dailySettlementEnabled"] = nil }
        if context.references == .unread {
            fields = fields.filter { StoreActionText.idKind($0.key) != .record }
        }
    }

    // MARK: Rows

    private func rows(_ key: String, _ value: JSONValue) -> [PreviewRow] {
        let label = PreviewFields.label(key, operation: operation)
        switch (key, value) {
        case let ("schedule", .object(days)): return weekRows(days)
        case let ("settlements", .array(entries)): return [PreviewRow(label: label, value: people(entries))]
        case let ("payrollPayoutRules", .object(rules)): return [PreviewRow(label: label, value: payoutRules(rules))]
        default: return [PreviewRow(label: label, value: text.text(value, key: key))]
        }
    }

    /// The weekly schedule: one row per weekday, Monday first, with everybody's name or `无人排班`.
    private func weekRows(_ days: [String: JSONValue]) -> [PreviewRow] {
        let weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        let known = weekdays.enumerated().map { index, day in
            let label = DateDisplay.weekdayName(index, chinese: MNStrings.isChinese)
            guard case let .array(members)? = days[day], !members.isEmpty else { return PreviewRow(label: label, value: tr("无人排班")) }
            return PreviewRow(label: label, value: text.text(.array(members), key: "membershipIds"))
        }
        let others = days.keys.filter { !weekdays.contains($0) }.sorted().compactMap { key in
            days[key].map { PreviewRow(label: PreviewFields.readable(key), value: text.text($0, key: key)) }
        }
        return known + others
    }

    /// Everybody whose cash is settled, with the remark of those who have one.
    private func people(_ entries: [JSONValue]) -> String {
        guard !entries.isEmpty else { return tr("无") }
        return entries.map { entry in
            let name = text.text(entry["membershipId"] ?? .string(""), key: "membershipId")
            guard let note = entry["note"]?.stringValue, !note.isEmpty else { return name }
            return tr("%@（%@）", name, note)
        }.joined(separator: WorkRecordPreview.listSeparator)
    }

    /// One line per kind of pay: when the cash part is paid and how much goes by check.
    private func payoutRules(_ rules: [String: JSONValue]) -> String {
        let kinds = [
            ("CASH_SERVICE", tr("现金大费")), ("CASH_TIP", tr("现金小费")), ("NON_CASH_SERVICE", tr("刷卡大费")), ("NON_CASH_TIP", tr("刷卡小费")),
        ]
        return kinds.compactMap { kind, name -> String? in
            guard let rule = rules[kind] else { return nil }
            guard case .object = rule else { return text.labelled(name, tr("未设置")) }
            let timing = rule["cashTiming"].map { text.text($0, key: "cashTiming") }
            let check = rule["checkBps"].map { tr("开支票比例") + " " + text.text($0, key: "checkBps") }
            return text.labelled(name, [timing, check].compactMap(\.self).joined(separator: " · "))
        }.joined(separator: "\n")
    }
}
