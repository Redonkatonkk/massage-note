import Foundation
@testable import MNStrings
import Testing

/// `apiErrorMessage` cases come from "uses stable API error codes for English errors" in `apps/web/lib/i18n.test.ts`.
@Suite("Server text")
struct ServerTextTests {
    @Test func `uses stable API error codes for English errors`() {
        inEnglish {
            #expect(MNStrings.apiErrorMessage(code: "INVALID_SESSION", messageZh: "登录已过期，请重新登录") == "Your session expired. Sign in again.")
            #expect(MNStrings.apiErrorMessage(code: "GIFT_CARD_SERIAL_DUPLICATE", messageZh: "重复").contains("already been recorded"))
            #expect(MNStrings.apiErrorMessage(code: "FUTURE_CODE", messageZh: "未来错误") == "Request failed (FUTURE_CODE).")
            #expect(
                MNStrings.apiErrorMessage(code: "RECORD_LIMIT_EXCEEDED", messageZh: "最多支持 999 笔")
                    .contains("more than 999 confirmed records"),
            )
        }
    }

    @Test func `uses the server message in Chinese`() {
        inChinese {
            #expect(MNStrings.apiErrorMessage(code: "INVALID_SESSION", messageZh: "登录已过期，请重新登录") == "登录已过期，请重新登录")
        }
    }

    @Test func `falls back to the message translation in English`() {
        inEnglish {
            #expect(
                MNStrings.apiErrorMessage(code: "CLIENT_UPGRADE_REQUIRED", messageZh: "当前 App 版本过旧，请更新后继续使用")
                    == "This version of the app is out of date. Update it to continue.",
            )
        }
    }

    /// Codes without an entry in the web's `API_ERROR_ENGLISH`: the English comes by the server's message, from the
    /// web's table or the app's own.
    @Test(arguments: [
        ("HANDOFF_EXCEEDS_CASH_INCOME", "分成金额不能超过分出人本单的现金收入", "cash earnings"),
        ("DAILY_SETTLEMENT_PENDING_PAYMENT", "当天还有未确认付款的记工，请结账后再结清全部工资", "still unpaid"),
        ("WEEKLY_DISPATCH_MEMBER_INVALID", "排工表中包含已停用或不可参与记工的员工，请刷新后重试", "no longer active"),
        ("DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED", "请先让店长为你设置全职或兼职", "Ask"),
        ("DAILY_RANKING_EMPLOYMENT_TYPE_REQUIRED", "请先设置全职或兼职：Mei、Anna", "Set every working member"),
    ])
    func `a server message without a coded entry still has English`(code: String, message: String, part: String) {
        inEnglish {
            #expect(MNStrings.apiErrorMessage(code: code, messageZh: message).contains(part))
        }
    }

    @Test func `missing message uses the web default`() {
        inChinese {
            #expect(MNStrings.apiErrorMessage(code: "HTTP_500", messageZh: "") == "请求失败，请稍后重试")
        }
        inEnglish {
            #expect(MNStrings.apiErrorMessage(code: "HTTP_500", messageZh: "") == "Request failed. Try again later.")
        }
    }

    @Test func `closing warning labels in Chinese use the server label`() {
        inChinese {
            #expect(MNStrings.closingWarningLabel(code: "CASH_UNSETTLED", labelZh: "员工现金尚未结清") == "员工现金尚未结清")
        }
    }

    @Test(arguments: [
        ("PENDING_PAYMENT", "Records awaiting payment"),
        ("TIP_MISSING", "Tips not confirmed"),
        ("PAYMENT_MISMATCH", "Collected service fees differ from performance after discounts"),
        ("MANUAL_PRICE", "Manual price reminders"),
        ("END_TIME_MISSING", "Missing end time"),
        ("CASH_UNSETTLED", "Employee cash is unsettled"),
    ])
    func `closing warning labels in English go by code`(code: String, english: String) {
        inEnglish {
            #expect(MNStrings.closingWarningLabel(code: code, labelZh: "改过的中文标签") == english)
        }
    }

    @Test func `unknown closing warnings translate the label`() {
        inEnglish {
            #expect(MNStrings.closingWarningLabel(code: "NEW_CHECK", labelZh: "待结账记录") == "Records awaiting payment")
            #expect(MNStrings.closingWarningLabel(code: "NEW_CHECK", labelZh: "新的检查项") == "新的检查项")
        }
    }

    @Test func `service pause message shows the local resume time`() throws {
        let resumesAt = try #require(ISO8601DateFormatter().date(from: "2026-12-19T00:00:00Z"))
        let newYork = try #require(TimeZone(identifier: "America/New_York"))
        inChinese {
            #expect(
                MNStrings.servicePauseMessage(resumesAt: resumesAt, timeZone: newYork)
                    == "云端数据库今日免费额度已用完，预计 19:00 自动恢复。期间不能查看或保存记录；请保留本页，恢复后刷新再提交。",
            )
        }
        inEnglish {
            #expect(
                MNStrings.servicePauseMessage(resumesAt: resumesAt, timeZone: newYork)
                    .contains("Service resumes automatically at about 19:00."),
            )
        }
    }

    @Test func `resume time is 24-hour and zero-padded`() throws {
        let date = try #require(ISO8601DateFormatter().date(from: "2026-12-19T05:07:00Z"))
        let utc = try #require(TimeZone(identifier: "UTC"))
        let tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
        #expect(MNStrings.resumeTime(date, timeZone: utc) == "05:07")
        #expect(MNStrings.resumeTime(date, timeZone: tokyo) == "14:07")
    }
}
