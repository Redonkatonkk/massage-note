import MNCore

extension AppError {
    /// What to show the user: `message` when the server sent one (already translated); otherwise a local
    /// message for the local codes in `AppError.Code`, for MNAuth's Firebase codes (`MNStrings.firebaseMessage`)
    /// and for each `kind`, worded like the web client.
    public var displayMessage: String {
        if !message.isEmpty { return message }
        return localCodeMessage ?? MNStrings.firebaseMessage(code: code) ?? kindMessage
    }

    /// `apps/web/lib/api.ts` (`RequestTimeoutError`, `ApiError`, `errorMessage`) and the web's offline notice.
    private var localCodeMessage: String? {
        switch code {
        case Code.network, Code.timeout: tr("网络连接失败，请检查网络后重试")
        case Code.offline: tr("网络已断开，请联网后重试")
        case Code.requestFailed, Code.decoding: tr("请求失败，请稍后重试")
        case Code.unknown: tr("操作失败，请稍后重试")
        default: nil
        }
    }

    /// Server errors without a message use the API's default wording for their status
    /// (`apps/api/src/common/api-exception.filter.ts`).
    private var kindMessage: String {
        switch kind {
        case .network: tr("网络连接失败，请检查网络后重试")
        case .unauthorized: statusDefault(tr("请先登录后再继续"))
        case .forbidden: statusDefault(tr("你没有执行此操作的权限"))
        case .conflict: statusDefault(tr("数据已发生变化，请刷新后重试"))
        case .validation: statusDefault(tr("请求内容不正确，请检查后重试"))
        case .rateLimited: statusDefault(tr("操作过于频繁，请稍后再试"))
        case let .servicePaused(resumesAt): MNStrings.servicePauseMessage(resumesAt: resumesAt)
        case .upgradeRequired: statusDefault(tr("当前 App 版本过旧，请更新后继续使用"))
        case .server: statusDefault(tr("系统暂时出现问题，请稍后再试"))
        case .unknown: tr("操作失败，请稍后重试")
        }
    }

    /// English prefers the code's own text from `api-errors.en.json`, as `MNStrings.apiErrorMessage` does.
    private func statusDefault(_ translated: String) -> String {
        MNStrings.isChinese ? translated : MNStrings.apiErrorEnglish(code: code) ?? translated
    }
}
