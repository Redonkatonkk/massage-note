@testable import FeatureBoard
import FeatureRecordEditor
import Foundation
import MNCore
import MNDesignSystem
import MNModels
import MNTestSupport
import SwiftUI
import Testing
import UIKit

/// `RecordTrack` in a window the width of a phone: the row scrolls by itself so 记一笔 stays in view when cards arrive
/// (`followRecordTrackEnd`, apps/web/lib/record-track-scroll.ts). `BoardRulesTests` covers which slot it goes to.
@MainActor
struct RecordTrackScrollTests {
    private struct Host: View {
        let model: BoardModel
        @Namespace private var zoom

        var body: some View {
            if let display = model.rowDisplays.first {
                RecordTrack(model: model, display: display, zoom: zoom)
                    // A test window has no scene to drive an animation: the scrolls land at once.
                    .transaction { $0.animation = nil }
            }
        }
    }

    private let window: UIWindow

    init() {
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 361, height: 300))
    }

    @Test func `the add tile stays in view after a quick record and after records of other devices`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        window.rootViewController = UIHostingController(rootView: Host(model: model))
        window.isHidden = false
        #expect(try await showsAddTile(cards: 4))

        // Other devices: one card, then two at once.
        for added in [["other-1"], ["other-2", "other-3"]] {
            var board = try #require(model.board.value)
            for id in added {
                var record = try #require(board.rows[0].workRecords.last)
                record.id = id
                record.startAt += 60
                board.rows[0].workRecords.append(record)
            }
            let read = board
            harness.server.boards.setValue([read.businessDate: read])
            model.replaceBoard(read)
            #expect(try await showsAddTile(cards: read.rows[0].workRecords.count))
        }

        try model.openQuickRecord(for: #require(model.board.value?.rows[0]))
        guard case let .quickRecord(quick) = model.sheet else { Issue.record("no sheet"); return }
        quick.startTime = ClockTime(hour: 23, minute: 0) ?? quick.startTime
        quick.choose(SampleData.catalog.serviceItems[0].priceOptions[0])
        await model.lastQuickWrite?.value
        model.sheetDismissed()
        #expect(try await showsAddTile(cards: 8))
    }

    /// record-track-scroll.test.ts, `follows new content only when still aligned`.
    @Test func `a row scrolled by hand stays there and follows again once the add tile is back in view`() async throws {
        let harness = try await BoardHarness.started()
        let model = harness.model
        window.rootViewController = UIHostingController(rootView: Host(model: model))
        window.isHidden = false
        #expect(try await showsAddTile(cards: 4))
        let track = try #require(Self.track(in: window))

        try await drag(track, to: 0)
        try receive("other-1", in: model)
        #expect(try await eventually { holds(track, cards: 5) })
        try await settle()
        #expect(track.contentOffset.x == 0)

        try await drag(track, to: track.contentSize.width - track.bounds.width)
        try receive("other-2", in: model)
        #expect(try await showsAddTile(cards: 6))
    }

    /// Scrolls the track as a finger does: SwiftUI learns of a drag from these calls of the scroll view, one layout apart.
    private func drag(_ track: UIScrollView, to offset: CGFloat) async throws {
        track.delegate?.scrollViewWillBeginDragging?(track)
        try await settle()
        track.contentOffset.x = offset
        try await settle()
        track.delegate?.scrollViewDidEndDragging?(track, willDecelerate: false)
        try await settle()
    }

    private func settle() async throws {
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(50))
    }

    /// Another device adds one card to the row.
    private func receive(_ id: String, in model: BoardModel) throws {
        var board = try #require(model.board.value)
        var record = try #require(board.rows[0].workRecords.last)
        record.id = id
        record.startAt += 60
        board.rows[0].workRecords.append(record)
        model.replaceBoard(board)
    }

    /// Waits until the track holds `cards` cards and 记一笔, its last slot, lies inside the viewport.
    private func showsAddTile(cards: Int) async throws -> Bool {
        try await eventually {
            guard let track = Self.track(in: window), holds(track, cards: cards) else { return false }
            let edge = track.contentSize.width - MNSpace.panel
            return track.contentOffset.x + track.bounds.width >= edge - 1 && track.contentOffset.x <= edge - MNSize.addTileWidth
        }
    }

    private func holds(_ track: UIScrollView, cards: Int) -> Bool {
        let width = CGFloat(cards) * (MNSize.chipWidth + MNSpace.item) + MNSize.addTileWidth + 2 * MNSpace.panel
        return abs(track.contentSize.width - width) < 1
    }

    private func eventually(_ condition: () -> Bool) async throws -> Bool {
        for _ in 0 ..< 100 {
            window.layoutIfNeeded()
            if condition() { return true }
            try await Task.sleep(for: .milliseconds(10))
        }
        return false
    }

    private static func track(in view: UIView) -> UIScrollView? {
        if let track = view as? UIScrollView { return track }
        for subview in view.subviews {
            if let track = track(in: subview) { return track }
        }
        return nil
    }
}
