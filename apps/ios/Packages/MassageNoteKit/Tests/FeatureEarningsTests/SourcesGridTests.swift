@testable import FeatureEarnings
import MNCore
import MNDesignSystem
@testable import MNStrings
import MNTestSupport
import SwiftUI
import Testing
import UIKit

/// The sources table of a day is a table on every phone at the default text size (design doc 5.4); only larger text turns
/// it into blocks.
struct SourcesGridTests {
    /// The phone's width less the page margins, and the column spacing the panel uses there.
    @Test(arguments: [(390.0, MNSpace.item), (375.0, MNSpace.label)])
    func `the table fits every phone in Chinese`(phone: CGFloat, spacing: CGFloat) {
        let rows = [SourceRow.Kind.cash, .nonCash, .total].map { kind in
            SourceRow(kind: kind, wageCents: 16800, tipCents: 5500, todayCents: 22300, monthToDateCents: 345_750)
        }
        let width = MNStrings.$languageOverride.withValue(.chinese) {
            UIHostingController(rootView: SourcesGrid(rows: rows, spacing: spacing).fixedSize()).sizeThatFits(in: CGSize(
                width: 1000,
                height: 1000,
            )).width
        }
        #expect(width <= phone - 2 * MNSpace.page)
    }
}
