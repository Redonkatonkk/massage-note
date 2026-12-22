@testable import FeatureBoard
import Foundation
import MNCore
import MNDesignSystem
import MNModels
import MNSharedUI
@testable import MNStrings
import MNTestSupport
import SwiftUI
import Testing
import UIKit

/// The board at accessibility text sizes (tech spec 10.5: nothing is cut off) on the narrowest iPhone, 375 pt wide, where
/// two parts of a row no longer fit side by side.
@MainActor
struct BoardLargeTextTests {
    private static let phone: CGFloat = 375
    /// The width of a sheet's content and of a panel on the board.
    private static let content = phone - 2 * MNSpace.page

    private func height(_ view: some View, width: CGFloat, offered: CGFloat = .greatestFiniteMagnitude) -> CGFloat {
        UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: width, height: offered)).height
    }

    private func sheet(employee: String = "Mei Lin", prices: Int = 3) -> QuickRecordModel {
        var catalog = SampleData.catalog
        catalog.serviceItems[0].priceOptions = Array(catalog.serviceItems[0].priceOptions.prefix(prices))
        return QuickRecordModel(
            employeeMembershipID: SampleData.ID.mei,
            employeeName: employee,
            businessDate: SampleData.businessDate,
            timeZone: .gmt,
            catalog: catalog,
            startTime: StoreTime.now(in: .gmt),
            key: IdempotencyKey(),
        )
    }

    // MARK: Quick record

    /// Tapping a duration saves at once, so the name must not end in `…`.
    @Test(arguments: [DynamicTypeSize.large, .accessibility5])
    func `the quick record title takes as many lines as the name needs`(size: DynamicTypeSize) {
        let heights = [1, 6, 12].map { count in
            let name = Array(repeating: "Mei Lin", count: count).joined(separator: " ")
            return height(QuickRecordHeader(model: sheet(employee: name)).dynamicTypeSize(size), width: Self.phone)
        }
        #expect(heights[0] < heights[1] && heights[1] < heights[2])
    }

    @Test func `the quick record title keeps its lines in a sheet of half the screen`() {
        let header = QuickRecordHeader(model: sheet(employee: "Mei Lin Alexandra")).dynamicTypeSize(.accessibility5)
        #expect(height(header, width: Self.phone, offered: 150) == height(header, width: Self.phone))
    }

    /// In a quarter of the sheet `正常排工` took a line for each character.
    @Test func `the modes go two by two at accessibility text sizes`() {
        func modes(_ title: String, _ size: DynamicTypeSize) -> CGFloat {
            height(QuickModeSwitch(selection: .constant(.normal)) { _ in title }.dynamicTypeSize(size), width: Self.content)
        }
        #expect(modes("占位", .large) == MNSize.touch)
        // Two characters fit on a line, so four take two lines and not four.
        let oneLine = modes("占位", .accessibility5)
        #expect(modes("正常排工", .accessibility5) <= 2 * oneLine)
        #expect(oneLine >= 2 * MNSize.touch)
    }

    /// `$120` is wider than a third of the sheet.
    @Test func `each duration has a row of its own at accessibility text sizes`() {
        func durations(_ prices: Int, _ size: DynamicTypeSize) -> CGFloat {
            height(QuickDurations(model: sheet(prices: prices)).dynamicTypeSize(size), width: Self.content)
        }
        #expect(durations(3, .large) == durations(1, .large))
        #expect(durations(3, .accessibility5) >= 3 * durations(1, .accessibility5))
    }

    // MARK: Board

    /// Side by side, `awaiting` and `payment` broke in the middle of the word.
    @Test func `the day's notice gives the pill and its explanation the whole row`() {
        func fitted(_ view: some View) -> CGFloat {
            height(view.font(MNFont.label).dynamicTypeSize(.accessibility5), width: Self.content - 2 * MNSpace.panel)
        }
        MNStrings.$languageOverride.withValue(.english) {
            let status = tr("%d 笔待结账", 1)
            let detail = tr("结清后可日结")
            let notice = fitted(DayNotice(status, tone: .pending, detail: detail))
            #expect(abs(notice - fitted(StatusPill(status, tone: .pending)) - fitted(Text(detail)) - MNSpace.item) < 1)
        }
    }

    /// `Collected` and `Returning` are wider than the inside of a chip, whose width is fixed.
    @Test func `the labels of a chip stay inside it`() throws {
        var record = SampleData.meiRecords[0]
        record.customerType = .returning
        // A highlighted chip has no shadow: nothing at all is drawn beside it.
        record.isHighlighted = true
        let margin = 40
        let columns = try MNStrings.$languageOverride.withValue(.english) {
            let chip = RecordChip(RecordSummary(record), timeZone: .gmt, onOpen: {}, onOpenPayment: {})
            return try drawnColumns(chip.padding(.horizontal, CGFloat(margin)).dynamicTypeSize(.accessibility5))
        }
        #expect(columns.min() == margin)
        #expect(columns.max() == margin + Int(MNSize.chipWidth) - 1)
    }

    /// The pixel columns of `view`, one per point, that hold anything.
    private func drawnColumns(_ view: some View) throws -> [Int] {
        let renderer = ImageRenderer(content: view)
        renderer.scale = 1
        let image = try #require(renderer.cgImage)
        let (width, height) = (image.width, image.height)
        var alpha = [UInt8](repeating: 0, count: width * height)
        try alpha.withUnsafeMutableBytes { bytes in
            let context = try #require(CGContext(
                data: bytes.baseAddress,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width,
                space: CGColorSpaceCreateDeviceGray(),
                bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue,
            ))
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        return (0 ..< width).filter { column in
            (0 ..< height).contains { alpha[$0 * width + column] > 0 }
        }
    }
}
