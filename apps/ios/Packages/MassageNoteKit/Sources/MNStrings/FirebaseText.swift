public extension MNStrings {
    /// The message for a Firebase sign-in error code from MNAuth (`FIREBASE_` plus the SDK's error name without
    /// `ERROR_`), worded as `loginError` in apps/web/app/login/login-form.tsx, except where the web speaks of its page
    /// or site, which the app does not have; nil for a code the web does not list.
    /// `AppError.displayMessage` uses it. FeatureAuth ports the rest of `loginError`: for an unlisted code it shows
    /// its step's fallback text followed by `（code）`.
    static func firebaseMessage(code: String) -> String? {
        switch code {
        case "FIREBASE_NOT_CONFIGURED": tr("手机登录尚未配置，请联系系统管理员")
        case "FIREBASE_INVALID_PHONE_NUMBER": tr("手机号码格式不正确，请输入 10 位美国号码")
        case "FIREBASE_TOO_MANY_REQUESTS": tr("发送或验证次数过多，请稍后再试")
        case "FIREBASE_QUOTA_EXCEEDED": tr("短信发送已达到服务限额，请稍后联系店长")
        case "FIREBASE_CAPTCHA_CHECK_FAILED", "FIREBASE_INVALID_APP_CREDENTIAL", "FIREBASE_MISSING_APP_CREDENTIAL":
            tr("安全验证未通过，请重试")
        case "FIREBASE_APP_NOT_AUTHORIZED": tr("当前 App 尚未获得手机登录授权，请联系系统管理员")
        case "FIREBASE_OPERATION_NOT_ALLOWED": tr("Firebase 尚未启用手机号码登录，请联系系统管理员")
        case "FIREBASE_SESSION_EXPIRED": tr("验证码已过期，请重新发送")
        case "FIREBASE_INVALID_VERIFICATION_CODE": tr("验证码不正确，请检查后重试")
        case "FIREBASE_NETWORK_REQUEST_FAILED": tr("网络连接失败，请检查网络后重试")
        case "FIREBASE_WRONG_PASSWORD": tr("密码不正确，请检查后重试")
        default: nil
        }
    }
}
