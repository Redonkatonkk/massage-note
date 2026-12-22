import Dependencies
import Foundation

/// Whether this is the first launch since the app was installed. iOS keeps keychain items when an app is deleted,
/// so without this a reinstalled app would open the previous installation's session (MNAuth leaves that decision
/// to AppFeature). `UserDefaults` is deleted with the app, so a missing flag means a fresh install: `AppModel`
/// then clears the keychain session and Firebase's sign-in before reading it, and sets the flag.
nonisolated struct InstallMarker: Sendable {
    /// True until `markLaunched()` ran in this installation.
    var isFirstLaunch: @Sendable () -> Bool
    /// Records that this installation has launched.
    var markLaunched: @Sendable () -> Void

    /// A flag kept in memory, for tests and previews.
    static func inMemory(firstLaunch: Bool) -> InstallMarker {
        let value = LockIsolated(firstLaunch)
        return InstallMarker(isFirstLaunch: { value.value }, markLaunched: { value.setValue(false) })
    }
}

nonisolated extension InstallMarker: DependencyKey {
    private static let defaultsKey = "launchedSinceInstall"

    static let liveValue = InstallMarker(
        isFirstLaunch: { !UserDefaults.standard.bool(forKey: defaultsKey) },
        markLaunched: { UserDefaults.standard.set(true, forKey: defaultsKey) },
    )

    static var previewValue: InstallMarker { .inMemory(firstLaunch: false) }
    static var testValue: InstallMarker { .inMemory(firstLaunch: false) }
}

nonisolated extension DependencyValues {
    /// The first-launch flag (`InstallMarker`).
    var installMarker: InstallMarker {
        get { self[InstallMarker.self] }
        set { self[InstallMarker.self] = newValue }
    }
}
