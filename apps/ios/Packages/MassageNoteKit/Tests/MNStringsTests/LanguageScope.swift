@testable import MNStrings

/// Runs `body` as if the app ran in English. Task-local, so parallel tests do not interfere.
func inEnglish<R>(_ body: () throws -> R) rethrows -> R {
    try MNStrings.$languageOverride.withValue(.english, operation: body)
}

/// Runs `body` as if the app ran in Chinese.
func inChinese<R>(_ body: () throws -> R) rethrows -> R {
    try MNStrings.$languageOverride.withValue(.chinese, operation: body)
}
