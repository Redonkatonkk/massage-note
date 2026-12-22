// swift-tools-version: 6.2
import PackageDescription

// Module rules: apps/ios/docs/MODULES.md. Every target's `dependencies` below is the
// whole list of modules it may import; the compiler rejects anything else.

let mainActor: [SwiftSetting] = [.defaultIsolation(MainActor.self)]

let alamofire: Target.Dependency = .product(name: "Alamofire", package: "Alamofire")
let dependencies: Target.Dependency = .product(name: "Dependencies", package: "swift-dependencies")
let firebaseAuth: Target.Dependency = .product(name: "FirebaseAuth", package: "firebase-ios-sdk")
let keychain: Target.Dependency = .product(name: "SimpleKeychain", package: "SimpleKeychain")
let horizonCalendar: Target.Dependency = .product(name: "HorizonCalendar", package: "HorizonCalendar")
let popupView: Target.Dependency = .product(name: "PopupView", package: "PopupView")
let markdownUI: Target.Dependency = .product(name: "MarkdownUI", package: "swift-markdown-ui")
let snapshotTesting: Target.Dependency = .product(name: "SnapshotTesting", package: "swift-snapshot-testing")

/// Lower modules every feature module may use.
let shared: [Target.Dependency] = [
    "MNCore", "MNModels", "MNStrings", "MNDesignSystem", "MNAPI", "MNSession", "MNSharedUI", dependencies,
]

/// A feature module and its test target. The tests may import the feature, the shared modules and `testExtra`
/// (every module a test file imports is declared here, not reached through another target).
func feature(_ name: String, _ extra: [Target.Dependency] = [], tests testExtra: [Target.Dependency] = []) -> [Target] {
    [
        .target(name: name, dependencies: shared + extra, swiftSettings: mainActor),
        .testTarget(
            name: name + "Tests",
            dependencies: [.target(name: name), "MNTestSupport"] + shared + testExtra,
            swiftSettings: mainActor,
        ),
    ]
}

let modules = [
    "MNCore", "MNModels", "MNStrings", "MNDesignSystem", "MNNetworking", "MNAuth", "MNAPI", "MNRealtime",
    "MNSession", "MNSharedUI", "MNTestSupport",
    "FeatureAuth", "FeatureStoreAccess", "FeatureRecordEditor", "FeatureSales", "FeatureEarnings",
    "FeatureClosing", "FeatureBoard", "FeatureInsights", "FeatureAssistant", "FeatureProfile", "AppFeature",
]

let package = Package(
    name: "MassageNoteKit",
    defaultLocalization: "zh-Hans",
    platforms: [.iOS(.v18)],
    // One library per module so xcodebuild gets a scheme per module (scripts/build-module.sh).
    // The app links only AppFeature.
    products: modules.map { .library(name: $0, targets: [$0]) },
    dependencies: [
        .package(url: "https://github.com/firebase/firebase-ios-sdk", from: "13.3.0"),
        .package(url: "https://github.com/Alamofire/Alamofire", from: "5.12.2"),
        .package(url: "https://github.com/auth0/SimpleKeychain", from: "1.4.0"),
        .package(url: "https://github.com/pointfreeco/swift-dependencies", from: "1.17.2"),
        .package(url: "https://github.com/airbnb/HorizonCalendar", from: "2.0.0"),
        .package(url: "https://github.com/exyte/PopupView", from: "5.0.11"),
        .package(url: "https://github.com/gonzalezreal/swift-markdown-ui", from: "2.4.1"),
        .package(url: "https://github.com/pointfreeco/swift-snapshot-testing", from: "1.19.7"),
    ],
    targets: [
        // Layer 0: pure Swift values
        .target(name: "MNCore"),
        .testTarget(name: "MNCoreTests", dependencies: ["MNCore"]),
        .target(name: "MNModels", dependencies: ["MNCore"]),
        .testTarget(name: "MNModelsTests", dependencies: ["MNModels", "MNCore", "MNTestSupport"]),

        // Layer 1: infrastructure
        .target(name: "MNStrings", dependencies: ["MNCore"], resources: [.process("Resources")]),
        .testTarget(name: "MNStringsTests", dependencies: ["MNStrings", "MNCore"]),
        .target(name: "MNDesignSystem", dependencies: ["MNCore", "MNStrings"], swiftSettings: mainActor),
        .target(name: "MNNetworking", dependencies: ["MNCore", "MNModels", "MNStrings", alamofire, dependencies]),
        .testTarget(
            name: "MNNetworkingTests",
            dependencies: ["MNNetworking", "MNCore", "MNModels", "MNStrings", "MNTestSupport", dependencies],
        ),

        // Layer 2: data and shared UI
        .target(name: "MNAuth", dependencies: ["MNNetworking", "MNModels", "MNCore", firebaseAuth, keychain, dependencies]),
        .testTarget(name: "MNAuthTests", dependencies: ["MNAuth", "MNCore", "MNModels", "MNNetworking", dependencies]),
        .target(name: "MNAPI", dependencies: ["MNNetworking", "MNModels", "MNCore", dependencies]),
        .target(name: "MNRealtime", dependencies: ["MNNetworking", "MNCore", dependencies]),
        .testTarget(name: "MNRealtimeTests", dependencies: ["MNRealtime", "MNCore", "MNNetworking", dependencies]),
        .target(name: "MNSession", dependencies: ["MNAPI", "MNRealtime", "MNModels", "MNCore", dependencies], swiftSettings: mainActor),
        .testTarget(
            name: "MNSessionTests",
            dependencies: ["MNSession", "MNAPI", "MNRealtime", "MNModels", "MNCore", "MNTestSupport", dependencies],
            swiftSettings: mainActor,
        ),
        .target(
            name: "MNSharedUI",
            dependencies: ["MNDesignSystem", "MNSession", "MNModels", "MNCore", "MNStrings", horizonCalendar, popupView],
            swiftSettings: mainActor,
        ),
        .testTarget(
            name: "MNSharedUITests",
            dependencies: ["MNSharedUI", "MNDesignSystem", "MNModels", "MNCore", "MNStrings"],
            swiftSettings: mainActor,
        ),

        // Shared by test targets only
        .target(name: "MNTestSupport", dependencies: ["MNModels", "MNCore"], resources: [.copy("Fixtures")]),

        // Layer 4: assembly
        .target(
            name: "AppFeature",
            dependencies: shared + [
                "MNAuth", "MNRealtime", "MNNetworking",
                "FeatureAuth", "FeatureStoreAccess", "FeatureBoard", "FeatureEarnings",
                "FeatureInsights", "FeatureAssistant", "FeatureProfile",
            ],
            swiftSettings: mainActor,
        ),
        .testTarget(
            name: "AppFeatureTests",
            dependencies: shared + ["AppFeature", "MNAuth", "MNNetworking", "MNRealtime", "MNTestSupport"],
            swiftSettings: mainActor,
        ),
        // Tech spec 12.2: every page drawn with SampleData. It draws only inside the SnapshotHost app (project.yml,
        // scripts/snapshots.sh, MODULES.md "Snapshot tests"); in a package run it compiles and its suites are skipped.
        .testTarget(
            name: "SnapshotTests",
            dependencies: shared + [
                "AppFeature", "FeatureAuth", "FeatureStoreAccess", "FeatureBoard", "FeatureRecordEditor",
                "FeatureSales", "FeatureEarnings", "FeatureClosing", "FeatureInsights", "FeatureAssistant",
                "FeatureProfile", "MNNetworking", "MNRealtime", "MNTestSupport", snapshotTesting,
            ],
            exclude: ["__Snapshots__"],
            swiftSettings: mainActor,
        ),
    ]
        // Layer 3: one module per feature
        + feature("FeatureAuth", ["MNAuth"], tests: ["MNAuth"])
        + feature("FeatureStoreAccess")
        + feature("FeatureRecordEditor")
        + feature("FeatureSales", tests: ["MNRealtime"])
        + feature("FeatureEarnings")
        + feature("FeatureClosing", ["FeatureRecordEditor", "FeatureEarnings"], tests: ["FeatureRecordEditor"])
        + feature(
            "FeatureBoard",
            ["FeatureRecordEditor", "FeatureSales", "FeatureClosing", "FeatureEarnings"],
            tests: ["FeatureRecordEditor"],
        )
        + feature("FeatureInsights")
        + feature("FeatureAssistant", [markdownUI])
        + feature("FeatureProfile", ["FeatureStoreAccess", "MNAuth"]),
)
