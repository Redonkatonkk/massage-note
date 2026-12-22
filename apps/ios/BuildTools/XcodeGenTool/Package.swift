// swift-tools-version: 6.0
import PackageDescription

// Pins xcodegen for apps/ios/scripts. Each tool has its own package because
// XcodeGen 2.49 and SwiftLint 0.65 require incompatible Yams versions.
let package = Package(
    name: "XcodeGenTool",
    platforms: [.macOS(.v13)],
    dependencies: [.package(url: "https://github.com/yonaskolb/XcodeGen", exact: "2.49.1")],
    targets: [.target(name: "XcodeGenTool", path: "Sources")]
)
