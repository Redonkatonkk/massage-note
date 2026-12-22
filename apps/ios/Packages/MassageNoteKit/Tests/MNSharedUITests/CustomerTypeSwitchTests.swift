import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import SwiftUI
import Testing
import UIKit

struct CustomerTypeSwitchTests {
    /// The quick record sheet and the editor share one control: with accessibility text it stays inside the width it is
    /// given, and each segment is at least 44 pt tall.
    @Test(arguments: [DynamicTypeSize.large, .accessibility4])
    func `the switch fits the width it is given`(size: DynamicTypeSize) {
        let width: CGFloat = 393 - 2 * MNSpace.page
        let view = CustomerTypeSwitch(selection: .constant(WorkRecordCustomerType.new)).dynamicTypeSize(size)
        let fitted = UIHostingController(rootView: view)
            .sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude))
        #expect(fitted.width <= width)
        #expect(fitted.height >= MNSize.touch)
    }
}
