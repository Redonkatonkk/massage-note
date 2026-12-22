@testable import AppFeature
@testable import FeatureAssistant
@testable import FeatureAuth
@testable import FeatureBoard
import FeatureProfile
@testable import FeatureSales
@testable import FeatureStoreAccess
import MNTestSupport
import SwiftUI
import Testing

// The pages without a mockup (tech spec 12.2): one snapshot each, which the user confirms once to make it the
// reference.

extension Snapshots {
    @Suite(.chinese)
    struct OtherPages {
        /// The first sign-in page (phone number), with the keyboard its field brings up put away.
        @Test func `sign in`() async throws {
            try await withSnapshotWindow(snapshotAccountRoot { AuthFlowView() }) { page in
                try await page.dismissKeyboard()
                try page.verify("sign-in")
            }
        }

        /// The no-store screen: join a store by its code (with sign-out and account deletion below), keyboard put away.
        @Test func `join store`() async throws {
            let join = snapshotAccountRoot {
                JoinStoreView(defaultDisplayName: "Mei", isRoot: true) { DeleteAccountView() }
            }
            try await withSnapshotWindow(join) { page in
                try await page.dismissKeyboard()
                try page.verify("join-store")
            }
        }

        /// The month calendar behind the board's date button.
        @Test func calendar() async throws {
            try await drawBoard(.owner, name: "calendar") { page, board in
                board.openCalendar()
                try await page.settle { board.calendarMarks != nil }
            }
        }

        /// 记录卖卡 from the board's gift card panel.
        @Test func `gift card sale`() async throws {
            let store = try await SnapshotStore.open(.owner)
            let board = store.boardModel()
            let trigger = SheetTrigger<GiftCardSaleFormModel>()
            let content = PresentingSheet(content: store.tabBar(board: board), trigger: trigger) { form in
                GiftCardSaleFormView(model: form)
            }
            try await withSnapshotWindow(store.root(content)) { page in
                try await page.settle { board.board.value != nil }
                let day = try #require(board.board.value)
                let sales = GiftCardSalesModel(context: store.context, toasts: store.toasts) {}
                sales.openCreate(board: day)
                let form = try #require(sales.form)
                trigger.item = form
                try await page.settle()
                try page.verify("gift-card-sale")
            }
            store.close()
        }

        /// 记跑客 from the board's lost customer panel.
        @Test func `lost customer`() async throws {
            let store = try await SnapshotStore.open(.owner)
            let board = store.boardModel()
            let trigger = SheetTrigger<LostCustomerFormModel>()
            let content = PresentingSheet(content: store.tabBar(board: board), trigger: trigger) { form in
                LostCustomerFormView(model: form)
            }
            try await withSnapshotWindow(store.root(content)) { page in
                try await page.settle { board.board.value != nil }
                let lost = LostCustomersModel(
                    context: store.context,
                    toasts: store.toasts,
                    businessDate: SampleData.businessDate,
                    isDayClosed: false,
                )
                await lost.appear()
                lost.openCreate()
                let form = try #require(lost.form)
                trigger.item = form
                try await page.settle()
                try page.verify("lost-customer")
            }
            store.close()
        }

        /// 每周排工 from the board's menu.
        @Test func `weekly dispatch`() async throws {
            try await drawBoard(.owner, name: "weekly-dispatch") { page, board in
                board.openWeeklyDispatch()
                try await page.settle()
            }
        }

        /// The assistant tab: an answer with a Markdown table, then an action waiting to be confirmed.
        @Test func assistant() async throws {
            try await drawTab(.assistant, of: .owner, name: "assistant")
        }

        /// What a member agrees to before the first question or recording.
        @Test func `assistant consent`() async throws {
            try await drawAssistantConsent(name: "assistant-consent")
        }

        /// The owner's 我的 tab.
        @Test func profile() async throws {
            try await drawTab(.profile, of: .owner, name: "profile")
        }
    }
}

/// The consent sheet over the assistant tab.
@MainActor
func drawAssistantConsent(name: String, sourceLocation: SourceLocation = #_sourceLocation) async throws {
    let store = try await SnapshotStore.open(.owner)
    let trigger = SheetTrigger<ConsentQuestion>()
    let content = PresentingSheet(content: store.tabBar(.assistant), trigger: trigger) { _ in
        AssistantConsentSheet(site: URL(filePath: "/")) {}
    }
    try await withSnapshotWindow(store.root(content)) { page in
        try await page.settle(sourceLocation: sourceLocation)
        trigger.item = ConsentQuestion()
        try await page.settle(sourceLocation: sourceLocation)
        try page.verify(name, sourceLocation: sourceLocation)
    }
    store.close()
}

private struct ConsentQuestion: Identifiable {
    let id = 0
}
