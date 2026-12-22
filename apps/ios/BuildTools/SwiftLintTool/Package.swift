// swift-tools-version: 6.0
import PackageDescription

// Pins swiftlint for apps/ios/scripts. Each tool has its own package because
// XcodeGen 2.49 and SwiftLint 0.65 require incompatible Yams versions.
let package = Package(
    name: "SwiftLintTool",
    platforms: [.macOS(.v13)],
    dependencies: [.package(url: "https://github.com/realm/SwiftLint", exact: "0.65.1")],
    targets: [.target(name: "SwiftLintTool", path: "Sources")]
)
