import Foundation
import SnapshotTesting
import SwiftUI
import Testing
import UIKit

/// Where the snapshots are drawn and kept (apps/ios/docs/MODULES.md, "Snapshot tests").
///
/// A page is shown in a 390×844 window of the SnapshotHost app's scene and captured with
/// `drawHierarchy(in:afterScreenUpdates:)` at 2× (the size of `docs/engineering/ios/shots`). That needs a real
/// `UIWindowScene`: in a package test there is no `UIApplication`, `drawHierarchy` draws nothing and `CALayer.render`
/// leaves out Liquid Glass (tab bar, bar buttons, sheet backgrounds) and never presents sheets. So the suites run only
/// inside SnapshotHost (`scripts/snapshots.sh`) and are skipped elsewhere.
nonisolated enum SnapshotHost {
    static let bundleIdentifier = "com.waltonjin.massagenote.snapshothost"

    /// True inside the SnapshotHost app.
    static var isRunning: Bool { Bundle.main.bundleIdentifier == bundleIdentifier }

    /// `MN_SNAPSHOT_RECORD=1` (from `scripts/snapshots.sh record`) writes every reference image again.
    static var isRecording: Bool { ProcessInfo.processInfo.environment["MN_SNAPSHOT_RECORD"] == "1" }

    /// `apps/ios`, found from this file's path (the simulator shares the Mac's file system).
    static let iosRoot = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // Support
        .deletingLastPathComponent() // SnapshotTests
        .deletingLastPathComponent() // Tests
        .deletingLastPathComponent() // MassageNoteKit
        .deletingLastPathComponent() // Packages
        .deletingLastPathComponent() // ios

    /// The reference images, committed with the tests.
    static let referenceDirectory = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .appendingPathComponent("__Snapshots__")

    /// A copy of every image drawn, for people to look at (`apps/ios/build/screens/<name>.png`, not committed).
    static let screensDirectory = iosRoot.appendingPathComponent("build/screens")
}

/// A window of the host's scene showing one page at the size of the mockups.
@MainActor
final class SnapshotWindow {
    static let size = CGSize(width: 390, height: 844)
    /// Pixels per point of the images: the mockup shots are 780×1688.
    static let scale: CGFloat = 2

    let window: UIWindow

    /// Shows `content` in a new key window: light mode, `contentSize` text, the bottom inset of a 390×844 iPhone.
    init(_ content: some View, contentSize: UIContentSizeCategory = .large) throws {
        let scene = try #require(
            UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first,
            "SnapshotHost has no window scene",
        )
        window = InsetWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: Self.size)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .light
        window.traitOverrides.preferredContentSizeCategory = contentSize
        // Capture the same frame of continuous effects on every run.
        window.rootViewController = UIHostingController(rootView: content.environment(\.scenePhase, .inactive))
        window.makeKeyAndVisible()
    }

    /// Waits until `isReady` holds (reads done), then until the page has come to rest: no push or presentation is
    /// running and the page looks the same in three captures in a row. A fixed wait is not enough on a busy Mac, where
    /// a zoom transition can start late and end up in the picture.
    func settle(
        timeout: Duration = .seconds(10),
        sourceLocation: SourceLocation = #_sourceLocation,
        until isReady: () -> Bool = { true },
    ) async throws {
        let deadline = ContinuousClock.now + timeout
        while !isReady() {
            guard ContinuousClock.now < deadline else {
                Issue.record("The page did not get ready in time", sourceLocation: sourceLocation)
                break
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        window.layoutIfNeeded()
        // What the action started (a sheet, a push) may begin a moment later.
        try await Task.sleep(for: .milliseconds(700))

        let restDeadline = ContinuousClock.now + timeout
        var last: Data?
        var sameFrames = 0
        while sameFrames < 2 {
            guard ContinuousClock.now < restDeadline else {
                Issue.record("The page did not come to rest in time", sourceLocation: sourceLocation)
                return
            }
            try await Task.sleep(for: .milliseconds(250))
            let frame = isInTransition ? nil : draw(scale: 1).pngData()
            sameFrames = frame != nil && frame == last ? sameFrames + 1 : 0
            last = frame
        }
    }

    /// A view controller of the page is being pushed, popped, presented or dismissed.
    private var isInTransition: Bool {
        var queue = [window.rootViewController].compactMap(\.self)
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if next.transitionCoordinator != nil || next.isBeingPresented || next.isBeingDismissed { return true }
            queue.append(contentsOf: next.children)
            if let presented = next.presentedViewController, presented.presentingViewController === next {
                queue.append(presented)
            }
        }
        return false
    }

    /// Ends editing in the page. The software keyboard runs in another process and is never drawn, so a page that
    /// focuses a field when it opens would show an empty band where the keyboard goes; this draws it with the keyboard
    /// put away instead. The page takes the focus some time after it appears, and its blinking cursor never comes to
    /// rest, so this waits for the focus first: call it instead of `settle()`, not after it.
    func dismissKeyboard(timeout: Duration = .seconds(10), sourceLocation: SourceLocation = #_sourceLocation) async throws {
        let deadline = ContinuousClock.now + timeout
        while !Self.hasFocus(in: window) {
            guard ContinuousClock.now < deadline else {
                Issue.record("The page focused no field in time", sourceLocation: sourceLocation)
                break
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        window.endEditing(true)
        try await settle(sourceLocation: sourceLocation)
    }

    private static func hasFocus(in view: UIView) -> Bool {
        view.isFirstResponder || view.subviews.contains { hasFocus(in: $0) }
    }

    /// Scrolls the page's main scroll view (the outermost vertical one) to its end.
    func scrollToEnd() {
        guard let scrollView = Self.mainScrollView(in: window) else {
            Issue.record("No scroll view on the page")
            return
        }
        let insets = scrollView.adjustedContentInset
        let end = scrollView.contentSize.height + insets.bottom - scrollView.bounds.height
        scrollView.setContentOffset(CGPoint(x: scrollView.contentOffset.x, y: max(end, -insets.top)), animated: false)
    }

    /// Draws the window, keeps a copy in `build/screens/<name>.png` and compares it with the reference image
    /// `__Snapshots__/<name>.png` (records it when missing or when recording).
    func verify(_ name: String, sourceLocation: SourceLocation = #_sourceLocation) throws {
        let image = draw()
        let data = try #require(image.pngData(), sourceLocation: sourceLocation)
        let files = FileManager.default
        try files.createDirectory(at: SnapshotHost.screensDirectory, withIntermediateDirectories: true)
        try data.write(to: SnapshotHost.screensDirectory.appendingPathComponent("\(name).png"))

        let reference = SnapshotHost.referenceDirectory.appendingPathComponent("\(name).png")
        if SnapshotHost.isRecording || !files.fileExists(atPath: reference.path) {
            let existed = files.fileExists(atPath: reference.path)
            try files.createDirectory(at: SnapshotHost.referenceDirectory, withIntermediateDirectories: true)
            try data.write(to: reference)
            if !SnapshotHost.isRecording, !existed {
                Issue.record("Recorded a new reference image: \(reference.lastPathComponent)", sourceLocation: sourceLocation)
            }
            return
        }
        let expected = try #require(UIImage(data: Data(contentsOf: reference), scale: Self.scale), sourceLocation: sourceLocation)
        let diffing = Diffing<UIImage>.image(precision: 0.995, perceptualPrecision: 0.98, scale: Self.scale)
        if let (message, attachments) = diffing.diffV2(expected, image) {
            for case let .data(data, attachment) in attachments where attachment == "difference.png" {
                try data.write(to: SnapshotHost.screensDirectory.appendingPathComponent("\(name)-difference.png"))
            }
            Issue.record(
                "\(name) differs from \(reference.lastPathComponent): \(message) (new: build/screens/\(name).png)",
                sourceLocation: sourceLocation,
            )
        }
    }

    /// Closes the page: dismisses what it presents and removes the window.
    func close() async {
        window.rootViewController?.dismiss(animated: false)
        window.isHidden = true
        window.rootViewController = nil
        try? await Task.sleep(for: .milliseconds(200))
    }

    private func draw(scale: CGFloat = SnapshotWindow.scale) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = true
        let bounds = CGRect(origin: .zero, size: Self.size)
        return UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
            if !window.drawHierarchy(in: bounds, afterScreenUpdates: true) {
                Issue.record("drawHierarchy drew nothing")
            }
        }
    }

    private static func mainScrollView(in view: UIView) -> UIScrollView? {
        var queue = [view]
        while !queue.isEmpty {
            let next = queue.removeFirst()
            if let scrollView = next as? UIScrollView, !next.isHidden, next.window != nil,
               scrollView.bounds.width >= size.width - 1, scrollView.contentSize.height > scrollView.bounds.height {
                return scrollView
            }
            queue.append(contentsOf: next.subviews)
        }
        return nil
    }
}

/// The bottom safe area of a 390×844 iPhone (34 pt). The window is shorter than the simulator's screen, so without
/// this its bottom inset would be what is left of the larger phone's. The top inset stays the simulator's.
private final class InsetWindow: UIWindow {
    override var safeAreaInsets: UIEdgeInsets {
        var insets = super.safeAreaInsets
        insets.bottom = 34
        return insets
    }
}
