@testable import FeatureClosing
import MNModels
import Testing

/// Port of `apps/web/lib/closing.test.ts` (日结提示分级), case by case (tech spec appendix C), plus the unknown-code
/// rule of tech spec 9.9 and the cash case `homeClosingAction` has but the web test does not cover.
struct ClosingActionTests {
    // A nil `blocking` is an old response without the field (the web test's `undefined`).
    // swiftlint:disable:next discouraged_optional_boolean
    private func warning(_ code: ClosingWarningCode, _ blocking: Bool? = nil) -> ClosingWarning {
        ClosingWarning(code: code, labelZh: code.rawValue, blocking: blocking, count: 1, recordIds: ["record-1"])
    }

    /// `closing.test.ts`: 「手动改价只提醒，不阻止正常日结」
    @Test func `a manual price only warns and does not block closing`() {
        let manualPrice = warning(.manualPrice, false)
        #expect(HomeClosingAction.isBlocking(manualPrice) == false)
        #expect(HomeClosingAction.hasBlocking([manualPrice]) == false)
    }

    /// `closing.test.ts`: 「待结账等异常继续阻止正常日结」
    @Test func `pending payment and other issues still block closing`() {
        #expect(HomeClosingAction.hasBlocking([warning(.manualPrice, false), warning(.pendingPayment, true)]))
    }

    /// `closing.test.ts`: 「兼容没有 blocking 字段的旧响应」
    @Test func `an old response without blocking is read by its code`() {
        #expect(HomeClosingAction.isBlocking(warning(.manualPrice)) == false)
        #expect(HomeClosingAction.isBlocking(warning(.paymentMismatch)))
    }

    /// `closing.test.ts`: 「首页在检查通过或只有非阻塞提醒时直接正常日结」
    @Test func `the board closes at once when checks pass or only reminders remain`() {
        #expect(HomeClosingAction(isClosed: false, warnings: []) == .close)
        #expect(HomeClosingAction(isClosed: false, warnings: [warning(.manualPrice, false)]) == .close)
    }

    /// `closing.test.ts`: 「首页遇到真正阻塞项时转到财务日结页面」
    @Test func `the board opens the closing page for a real blocking check`() {
        #expect(HomeClosingAction(isClosed: false, warnings: [warning(.pendingPayment, true)]) == .review)
    }

    /// `closing.test.ts`: 「首页已日结状态提供取消日结操作」
    @Test func `the board offers to reopen a closed day`() {
        #expect(HomeClosingAction(isClosed: true, warnings: []) == .cancel)
    }

    @Test func `unknown codes without blocking block, and the server's blocking wins`() {
        #expect(HomeClosingAction.isBlocking(warning(.unknown)))
        #expect(HomeClosingAction.isBlocking(warning(.unknown, false)) == false)
        #expect(HomeClosingAction(isClosed: false, warnings: [warning(.unknown)]) == .review)
    }

    @Test func `unsettled cash asks for confirmation before other checks on the board`() {
        let cash = ClosingWarning(code: .cashUnsettled, labelZh: "", blocking: true, count: 2)
        #expect(HomeClosingAction.hasUnsettledCash([cash]))
        #expect(HomeClosingAction(isClosed: false, warnings: [cash]) == .confirmCash)
        #expect(HomeClosingAction(isClosed: false, warnings: [warning(.pendingPayment, true), cash]) == .confirmCash)
        #expect(HomeClosingAction(isClosed: true, warnings: [cash]) == .cancel)
    }
}
