import Foundation
import MNCore
@testable import MNStrings
import Testing

@Suite("AppError.displayMessage")
struct AppErrorMessageTests {
    @Test func `server message wins`() {
        let error = AppError(kind: .conflict, code: "WORK_RECORD_VERSION_CONFLICT", message: "记工已在其他设备修改")
        inEnglish { #expect(error.displayMessage == "记工已在其他设备修改") }
    }

    @Test(arguments: [
        (AppError.Code.network, "网络连接失败，请检查网络后重试", "Network connection failed. Check your connection and try again."),
        (AppError.Code.timeout, "网络连接失败，请检查网络后重试", "Network connection failed. Check your connection and try again."),
        (AppError.Code.offline, "网络已断开，请联网后重试", "You’re offline. Reconnect and try again."),
        (AppError.Code.requestFailed, "请求失败，请稍后重试", "Request failed. Try again later."),
        (AppError.Code.decoding, "请求失败，请稍后重试", "Request failed. Try again later."),
        (AppError.Code.unknown, "操作失败，请稍后重试", "Operation failed. Try again later."),
    ])
    func `local codes`(code: String, chinese: String, english: String) {
        let error = AppError(kind: .unknown, code: code)
        inChinese { #expect(error.displayMessage == chinese) }
        inEnglish { #expect(error.displayMessage == english) }
    }

    @Test(arguments: [
        (AppError.Kind.network, "网络连接失败，请检查网络后重试", "Network connection failed. Check your connection and try again."),
        (.unauthorized, "请先登录后再继续", "Sign in to continue."),
        (.forbidden, "你没有执行此操作的权限", "You do not have permission to perform this operation."),
        (.conflict, "数据已发生变化，请刷新后重试", "The data changed. Refresh and try again."),
        (.validation, "请求内容不正确，请检查后重试", "The request is invalid. Check it and try again."),
        (.rateLimited, "操作过于频繁，请稍后再试", "Too many attempts. Try again later."),
        (.upgradeRequired, "当前 App 版本过旧，请更新后继续使用", "This version of the app is out of date. Update it to continue."),
        (.server, "系统暂时出现问题，请稍后再试", "Something went wrong. Try again later."),
        (.unknown, "操作失败，请稍后重试", "Operation failed. Try again later."),
    ])
    func `kinds without a message`(kind: AppError.Kind, chinese: String, english: String) {
        let error = AppError(kind: kind, code: "SOME_SERVER_CODE")
        inChinese { #expect(error.displayMessage == chinese) }
        inEnglish { #expect(error.displayMessage == english) }
    }

    @Test func `prefers the code's own English text`() {
        let error = AppError(kind: .unauthorized, code: "INVALID_SESSION")
        inChinese { #expect(error.displayMessage == "请先登录后再继续") }
        inEnglish { #expect(error.displayMessage == "Your session expired. Sign in again.") }
    }

    @Test func `service paused shows the resume time`() throws {
        let resumesAt = try #require(ISO8601DateFormatter().date(from: "2026-12-19T00:00:00Z"))
        let error = AppError(kind: .servicePaused(resumesAt: resumesAt), code: "DATABASE_QUOTA_EXHAUSTED")
        inChinese { #expect(error.displayMessage == MNStrings.servicePauseMessage(resumesAt: resumesAt)) }
        inEnglish { #expect(error.displayMessage.hasPrefix("Today's free cloud database quota is used up.")) }
    }

    @Test func `cancellation falls back to its kind`() {
        inChinese { #expect(AppError(CancellationError()).displayMessage == "操作失败，请稍后重试") }
    }
}
