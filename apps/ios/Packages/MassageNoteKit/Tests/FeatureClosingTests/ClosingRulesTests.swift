@testable import FeatureClosing
import MNCore
import MNModels
import MNSession
import MNStrings
import MNTestSupport
import Testing

/// The bottom button of tech spec 9.9, the check list order and wording, and the realtime rule.
struct ClosingRulesTests {
    // A nil `blocking` is an old response without the field (the web test's `undefined`).
    // swiftlint:disable:next discouraged_optional_boolean
    private func warning(_ code: ClosingWarningCode, blocking: Bool? = nil, ids: [String] = ["r1"]) -> ClosingWarning {
        ClosingWarning(code: code, labelZh: code.rawValue, blocking: blocking, count: max(ids.count, 1), recordIds: ids)
    }

    private let cash = ClosingWarning(code: .cashUnsettled, labelZh: "", blocking: true, count: 2)

    private func preview(_ warnings: [ClosingWarning], closing: ActiveClosingSummary? = nil) -> ClosingPreview {
        var preview = SampleData.closingPreview
        preview.warnings = warnings
        preview.isClosed = closing != nil
        preview.activeClosing = closing
        return preview
    }

    // MARK: Bottom button

    @Test func `no blocking check closes, a manual price only warns`() {
        #expect(ClosingPageAction(preview([])) == .close)
        #expect(ClosingPageAction(preview([warning(.manualPrice, blocking: false)])) == .close)
        #expect(ClosingPageAction(preview([warning(.manualPrice)])) == .close)
    }

    @Test func `only unsettled cash closes after a confirmation`() {
        #expect(ClosingPageAction(preview([cash])) == .closeConfirmingCash)
        #expect(ClosingPageAction(preview([cash, warning(.manualPrice, blocking: false)])) == .closeConfirmingCash)
    }

    @Test func `other blocking checks disable closing with a reason, even with cash unsettled`() {
        let pending = warning(.pendingPayment, blocking: true, ids: ["r4"])
        #expect(ClosingPageAction(preview([pending, cash])) == .blocked(reason: tr("还有 %d 笔待结账，结清后可日结。", 1)))
        #expect(ClosingPageAction(preview([warning(.unknown)])) == .blocked(reason: tr("还有 %d 项检查未通过，处理后可日结。", 1)))
    }

    @Test func `a closed day cancels with the active closing's version`() {
        let closing = ActiveClosingSummary(id: "c", cycleNo: 2, status: "CLOSED", isForced: true, version: 3, closedAt: .now)
        #expect(ClosingPageAction(preview([cash], closing: closing)) == .cancel(version: 3))
        var closedWithout = preview([])
        closedWithout.isClosed = true
        #expect(ClosingPageAction(closedWithout) == .cancel(version: nil))
    }

    @Test func `the reason names pending records when every blocking record is pending`() {
        // A pending record also misses its tip: still "check out N records".
        #expect(ClosingRules.blockedReason(SampleData.closingWarnings) == tr("还有 %d 笔待结账，结清后可日结。", 1))
        let mismatch = warning(.paymentMismatch, blocking: true, ids: ["r9"])
        let pending = warning(.pendingPayment, blocking: true, ids: ["r4"])
        #expect(ClosingRules.blockedReason([pending, mismatch]) == tr("还有 %d 项检查未通过，处理后可日结。", 2))
        #expect(ClosingRules.blockedReason([mismatch, cash]) == tr("还有 %d 项检查未通过，处理后可日结。", 1))
    }

    // MARK: Check list

    @Test func `blocking checks come first, reminders last`() {
        let manual = warning(.manualPrice, blocking: false)
        let pending = warning(.pendingPayment, blocking: true)
        #expect(ClosingRules.ordered([manual, pending, cash]) == [pending, cash, manual])
    }

    @Test func `the passed row lists the known checks without a warning`() {
        #expect(ClosingRules.passedChecks(SampleData.closingWarnings) == [.paymentMismatch, .endTimeMissing])
        #expect(ClosingRules.passedChecks([]) == ClosingRules.knownChecks)
        #expect(ClosingRules.passedChecks([warning(.manualPrice)]) == ClosingRules.knownChecks)
    }

    // MARK: Realtime

    @Test func `changes the page shows re-read it, others do not`() {
        let day = SampleData.businessDate
        #expect(ClosingRules.needsRefresh(after: .full, date: day))
        #expect(ClosingRules.needsRefresh(after: .entity(type: "work_record", businessDate: day, revision: 9), date: day))
        #expect(ClosingRules.needsRefresh(after: .entity(type: "work_record", businessDate: nil, revision: nil), date: day))
        #expect(ClosingRules.needsRefresh(after: .entity(type: "daily_cash_settlement", businessDate: day, revision: 9), date: day))
        #expect(ClosingRules.needsRefresh(after: .entity(type: "business_day_closing", businessDate: nil, revision: 9), date: day))
        #expect(!ClosingRules.needsRefresh(after: .entity(type: "lost_customer", businessDate: day, revision: 9), date: day))
        #expect(!ClosingRules.needsRefresh(after: .entity(type: "employee_closing_delivery", businessDate: day, revision: 9), date: day))
        // The web's narrowing: a record of another day does not change this day's checks or cash.
        let yesterday = day.adding(days: -1)
        #expect(!ClosingRules.needsRefresh(after: .entity(type: "work_record", businessDate: yesterday, revision: 9), date: day))
        #expect(ClosingRules.needsRefresh(after: .entity(type: "daily_cash_settlement", businessDate: yesterday, revision: 9), date: day))
    }
}
