// swift-tools-version: 6.0
import PackageDescription

// Pins swiftformat for apps/ios/scripts. Each tool has its own package because
// XcodeGen 2.49 and SwiftLint 0.65 require incompatible Yams versions.
let package = Package(
    name: "SwiftFormatTool",
    platforms: [.macOS(.v13)],
    dependencies: [.package(url: "https://github.com/nicklockwood/SwiftFormat", exact: "0.64.8")],
    targets: [.target(name: "SwiftFormatTool", path: "Sources")]
)
