import Foundation

// Text that comes from the server (tech spec 11.3).

extension MNStrings {
    /// The web's wording when an error response has no `messageZh` (`apps/web/lib/api.ts`, `ApiError`).
    static let defaultAPIErrorZh = "请求失败，请稍后重试"

    /// The user-facing message for an API error: Chinese uses `messageZh`; English looks up
    /// `api-errors.en.json[code]`, then `tr(messageZh)` (the tables hold the servers' fixed messages), then
    /// `messageWithNames(code:)`, then `Request failed (CODE).` Port of `translateApiError` in `apps/web/lib/i18n.ts`.
    public static func apiErrorMessage(code: String, messageZh: String) -> String {
        let message = messageZh.isEmpty ? defaultAPIErrorZh : messageZh
        guard !isChinese else { return message }
        let tables = TranslationTables.bundled
        return tables.apiErrors[code] ?? tables.english(for: message) ?? messageWithNames(code: code) ?? "Request failed (\(code))."
    }

    /// Errors whose Chinese message lists people, so no table can hold it: the English says what to do without them.
    private static func messageWithNames(code: String) -> String? {
        switch code {
        case "DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED": tr("请先为每位上班的成员设置全职或兼职")
        default: nil
        }
    }

    /// English for an API error code from `api-errors.en.json`; nil for codes the web does not translate.
    static func apiErrorEnglish(code: String) -> String? {
        TranslationTables.bundled.apiErrors[code]
    }

    /// A closing check label: Chinese `labelZh`; English by `code`, then `tr(labelZh)`.
    public static func closingWarningLabel(code: String, labelZh: String) -> String {
        guard !isChinese else { return labelZh }
        return closingWarningEnglish(code: code) ?? tr(labelZh)
    }

    /// The closing check codes from `apps/api/src/finance/closing-values.ts`, worded like the web's labels.
    private static func closingWarningEnglish(code: String) -> String? {
        switch code {
        case "PENDING_PAYMENT": tr("待结账记录")
        case "TIP_MISSING": tr("小费尚未确认")
        case "PAYMENT_MISMATCH": tr("实收大费与折后大费不一致")
        case "MANUAL_PRICE": tr("手动改价提醒")
        case "END_TIME_MISSING": tr("未填写结束时间")
        case "CASH_UNSETTLED": tr("员工现金尚未结清")
        default: nil
        }
    }

    /// The paused-service notice with the resume time as 24-hour `HH:mm` in `timeZone`
    /// (port of `servicePauseMessage` in `apps/web/lib/service-pause.ts`). For the app-wide banner.
    public static func servicePauseMessage(resumesAt: Date, timeZone: TimeZone = .current) -> String {
        tr(
            "云端数据库今日免费额度已用完，预计 %@ 自动恢复。期间不能查看或保存记录；请保留本页，恢复后刷新再提交。",
            resumeTime(resumesAt, timeZone: timeZone),
        )
    }

    /// `HH:mm`, 24-hour, like the web's `formatResumeTime`.
    static func resumeTime(_ date: Date, timeZone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }
}
