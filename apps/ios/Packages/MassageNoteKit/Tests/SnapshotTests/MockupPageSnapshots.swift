@testable import AppFeature
@testable import FeatureBoard
import MNModels
import MNTestSupport
import SwiftUI
import Testing
import UIKit

// The eight pages of docs/engineering/ios/shots (tech spec 12.2), and the board and the record editor at the largest
// accessibility text size. `scripts/compare-shots.swift` puts each next to its mockup.

extension Snapshots {
    @Suite(.chinese)
    struct MockupPages {
        /// `today.png`: the owner's board.
        @Test func `today board, owner`() async throws {
            try await drawBoard(.owner, name: "today-owner")
        }

        /// `today-emp.png`: Mei Lin's own board, four tabs.
        @Test func `today board, employee`() async throws {
            try await drawBoard(.employee, name: "today-employee")
        }

        /// `today-end.png`: the owner's board scrolled to the end (Grace, gift card sales, walk-aways).
        @Test func `today board, lower half`() async throws {
            try await drawBoard(.owner, name: "today-end") { page, _ in
                page.scrollToEnd()
                try await page.settle()
            }
        }

        /// `quick.png`: 记一笔 for Mei Lin over the owner's board.
        @Test func `quick record`() async throws {
            try await drawQuickRecord(name: "quick")
        }

        /// `record.png`: Mei Lin's Combo opened from the owner's board.
        @Test func `record editor`() async throws {
            try await drawRecordEditor(name: "record")
        }

        /// `earnings.png`: Mei Lin's 收入 tab on the sample day.
        @Test func earnings() async throws {
            try await drawTab(.earnings, of: .employee, name: "earnings")
        }

        /// `closing.png`: 日结 pushed from the owner's board.
        @Test func closing() async throws {
            try await drawClosing(name: "closing")
        }

        /// `insights.png`: the owner's 经营 tab.
        @Test func insights() async throws {
            try await drawTab(.insights, of: .owner, name: "insights")
        }

        /// The owner's board at `.accessibilityExtraExtraExtraLarge`: nothing may be cut off.
        @Test func `today board, largest text`() async throws {
            try await drawBoard(.owner, name: "today-owner-ax", contentSize: .accessibilityExtraExtraExtraLarge)
        }

        /// The record editor at `.accessibilityExtraExtraExtraLarge`.
        @Test func `record editor, largest text`() async throws {
            try await drawRecordEditor(name: "record-ax", contentSize: .accessibilityExtraExtraExtraLarge)
        }

        /// 记一笔 at `.accessibilityExtraExtraExtraLarge`.
        @Test func `quick record, largest text`() async throws {
            try await drawQuickRecord(name: "quick-ax", contentSize: .accessibilityExtraExtraExtraLarge)
        }

        /// Mei Lin's 收入 tab at `.accessibilityExtraExtraExtraLarge`.
        @Test func `earnings, largest text`() async throws {
            try await drawTab(.earnings, of: .employee, name: "earnings-ax", contentSize: .accessibilityExtraExtraExtraLarge)
        }

        /// 日结 at `.accessibilityExtraExtraExtraLarge`.
        @Test func `closing, largest text`() async throws {
            try await drawClosing(name: "closing-ax", contentSize: .accessibilityExtraExtraExtraLarge)
        }
    }
}

/// Draws the 记工 tab for `viewer` once its board is read, after `action` (opening a sheet, a page, scrolling).
@MainActor
func drawBoard(
    _ viewer: SnapshotViewer,
    name: String,
    contentSize: UIContentSizeCategory = .large,
    sourceLocation: SourceLocation = #_sourceLocation,
    action: (SnapshotWindow, BoardModel) async throws -> Void = { _, _ in },
) async throws {
    let store = try await SnapshotStore.open(viewer)
    let board = store.boardModel()
    try await withSnapshotWindow(store.tabs(board: board), contentSize: contentSize) { page in
        try await page.settle(sourceLocation: sourceLocation) { board.board.value != nil }
        try await action(page, board)
        try page.verify(name, sourceLocation: sourceLocation)
    }
    store.close()
}

/// A tab of the store other than 记工.
@MainActor
func drawTab(
    _ tab: AppTab,
    of viewer: SnapshotViewer,
    name: String,
    contentSize: UIContentSizeCategory = .large,
    sourceLocation: SourceLocation = #_sourceLocation,
) async throws {
    let store = try await SnapshotStore.open(viewer)
    try await withSnapshotWindow(store.tabs(tab), contentSize: contentSize) { page in
        try await page.settle(sourceLocation: sourceLocation)
        try page.verify(name, sourceLocation: sourceLocation)
    }
    store.close()
}

/// 记一笔 for Mei Lin over the owner's board.
@MainActor
func drawQuickRecord(
    name: String,
    contentSize: UIContentSizeCategory = .large,
    sourceLocation: SourceLocation = #_sourceLocation,
) async throws {
    try await drawBoard(.owner, name: name, contentSize: contentSize, sourceLocation: sourceLocation) { page, board in
        let row = try #require(board.board.value?.rows.first { $0.membershipId == SampleData.ID.mei })
        board.openQuickRecord(for: row)
        try await page.settle(sourceLocation: sourceLocation)
    }
}

/// 日结 pushed from the owner's board.
@MainActor
func drawClosing(
    name: String,
    contentSize: UIContentSizeCategory = .large,
    sourceLocation: SourceLocation = #_sourceLocation,
) async throws {
    try await drawBoard(.owner, name: name, contentSize: contentSize, sourceLocation: sourceLocation) { page, board in
        board.openClosing()
        try await page.settle(sourceLocation: sourceLocation)
    }
}

/// The record editor of Mei Lin's Combo (the first record of the day), opened from its chip on the owner's board.
@MainActor
func drawRecordEditor(
    name: String,
    contentSize: UIContentSizeCategory = .large,
    sourceLocation: SourceLocation = #_sourceLocation,
) async throws {
    try await drawBoard(.owner, name: name, contentSize: contentSize, sourceLocation: sourceLocation) { page, board in
        let record = try #require(board.board.value?.rows.flatMap(\.workRecords).first { $0.id == SampleData.ID.record(1) })
        board.openRecord(record)
        try await page.settle()
    }
}
