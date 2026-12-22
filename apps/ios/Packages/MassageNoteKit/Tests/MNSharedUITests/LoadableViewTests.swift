import MNCore
@testable import MNSharedUI
import SwiftUI
import Testing
import UIKit

/// `LoadableView` keeps the content below it alive: what a page opened from inside it (a form with a typed draft and an
/// unconfirmed write) must survive a failed read and the recovery from one.
struct LoadableViewTests {
    private let network = AppError(kind: .network, code: AppError.Code.network)

    @Observable
    final class Page {
        var state: Loadable<Int> = .loaded(1)
    }

    /// SwiftUI makes this view once per identity, so the same instance means the content was never rebuilt.
    private struct Marker: UIViewRepresentable {
        func makeUIView(context _: Context) -> MarkerView { MarkerView() }
        func updateUIView(_: MarkerView, context _: Context) {}
    }

    private final class MarkerView: UIView {}

    private struct Host: View {
        let page: Page

        var body: some View {
            LoadableView(page.state, retry: {}) { _ in Marker().frame(height: 40) }
        }
    }

    @Test func `the content is not rebuilt when a read fails and when it recovers`() async throws {
        let page = Page()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: Host(page: page))
        window.isHidden = false

        func marker() async throws -> MarkerView {
            for _ in 0 ..< 10 {
                window.layoutIfNeeded()
                try await Task.sleep(for: .milliseconds(5))
            }
            return try #require(Self.marker(in: window))
        }

        let first = try await marker()
        page.state = .failed(AppError(kind: .network, code: AppError.Code.network), previous: 1)
        #expect(try await marker() === first)
        page.state = .loading(previous: 1)
        #expect(try await marker() === first)
        page.state = .loaded(2)
        #expect(try await marker() === first)
    }

    private final class Reads {
        var total = 0
    }

    private struct ReadingHost: View {
        let page: Page
        let read: () -> Void

        var body: some View {
            LoadableView(page.state, retry: {}) { _ in Marker().frame(height: 40) }
                .task { read() }
        }
    }

    /// A page puts its first read in `.task` right on this view. It must not run again each time the skeleton, the
    /// failure and the content take turns: a read that fails would start the next one without end.
    @Test func `a task on the view runs once through every state`() async throws {
        let page = Page()
        page.state = .loading(previous: nil)
        let reads = Reads()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: ReadingHost(page: page) {
            reads.total += 1
        })
        window.isHidden = false

        func settle() async throws {
            for _ in 0 ..< 10 {
                window.layoutIfNeeded()
                try await Task.sleep(for: .milliseconds(5))
            }
        }

        try await settle()
        #expect(reads.total == 1)
        for state in [Loadable<Int>.failed(network, previous: nil), .loading(previous: nil), .loaded(1), .failed(network, previous: 1)] {
            page.state = state
            try await settle()
        }
        #expect(reads.total == 1)
    }

    @Observable
    final class Requests {
        var count = 0
    }

    private struct RequestHost: View {
        let requests: Requests
        let appeared: () -> Void
        let ran: () -> Void

        var body: some View {
            Color.clear
                .task { appeared() }
                .task(forEachNew: requests.count) { ran() }
        }
    }

    /// 重试 loaded a form, a page was pushed from it and closed again: the form must not be loaded over what was typed.
    @Test func `a request runs once, also when the view comes back from a pushed page`() async throws {
        let requests = Requests()
        let (appearances, runs) = (Reads(), Reads())
        let host = RequestHost(requests: requests) { appearances.total += 1 } ran: { runs.total += 1 }
        let navigation = UINavigationController(rootViewController: UIHostingController(rootView: host))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = navigation
        window.isHidden = false

        func settle() async throws {
            for _ in 0 ..< 10 {
                window.layoutIfNeeded()
                try await Task.sleep(for: .milliseconds(5))
            }
        }

        try await settle()
        #expect(runs.total == 0)
        requests.count += 1
        try await settle()
        #expect(runs.total == 1)

        navigation.pushViewController(UIViewController(), animated: false)
        try await settle()
        navigation.popViewController(animated: false)
        try await settle()
        // The return is real: the plain task ran again.
        #expect(appearances.total == 2)
        #expect(runs.total == 1)

        requests.count += 1
        try await settle()
        #expect(runs.total == 2)
    }

    private static func marker(in view: UIView) -> MarkerView? {
        if let marker = view as? MarkerView { return marker }
        for subview in view.subviews {
            if let marker = marker(in: subview) { return marker }
        }
        return nil
    }
}
