import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// Record states the demo snapshot lacks, written by hand against `responses/records.ts`.
struct WorkRecordFixtureTests {
    @Test func `placeholder has no service or payment`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-placeholder")
        #expect(record.status == .placeholder)
        #expect(record.endAt == nil)
        #expect(record.serviceSnapshot == nil)
        #expect(record.payment == nil)
        #expect(record.customerType == nil)
        #expect(record.grossFeeBaseCents == 0)
    }

    @Test func `pending record has wage but no payment`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-pending")
        #expect(record.status == .pendingPayment)
        #expect(record.customerType == .returning)
        #expect(record.serviceSnapshot?.name == "大身体")
        #expect(record.serviceSnapshot?.commissionBps == 6000)
        #expect(record.totalLargeFeeWageCents == 4800)
        #expect(record.totalTipCents == nil)
        #expect(record.employeeTotalIncomeCents == nil)
        #expect(record.payment == nil)
        #expect(record.businessDate == BusinessDate(year: 2026, month: 12, day: 18))
    }

    @Test func `gift card payment`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-gift-card")
        #expect(record.status == .confirmed)
        #expect(record.giftCardSerialNumber == "1038")
        #expect(record.giftCardServiceCents == 11000)
        #expect(record.payment?.giftCardServiceCents == 11000)
        #expect(record.payment?.cashTipCents == 2000)
        #expect(record.employeeTotalIncomeCents == 8600)
        #expect(record.paymentDifferenceCents == 0)
    }

    @Test func `handoff split with addon and automatic discount`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-handoff")
        #expect(record.handoffRecipientMembershipId == "7b000000-0000-4000-8000-000000000004")
        #expect(record.handoffAmountCents == 2000)
        #expect(record.handoffPaidBusinessDate == BusinessDate(year: 2026, month: 12, day: 17))
        #expect(record.handoffFromDrawer == true)
        #expect(record.businessDate == BusinessDate(year: 2026, month: 12, day: 17))
        #expect(record.addonSnapshots.map(\.shortName) == ["热石"])
        #expect(record.addonSnapshots[0].wageCents == 900)
        #expect(record.discountSnapshots[0].isAutomatic)
        #expect(record.discountSnapshots[0].sourceDiscountItemId == nil)
        #expect(record.totalLargeFeeWageCents == 8100)
        #expect(record.version == 3)
    }

    @Test func `deleted record keeps the version for undo`() throws {
        let record = try Fixture.decode(WorkRecord.self, "work-record-deleted")
        #expect(record.deletedAt == MNJSON.parseDate("2026-12-18T22:05:12.345Z"))
        #expect(record.version == 2)
        #expect(RestoreWorkRecordInput(version: record.version).version == 2)
    }

    @Test func `version conflict carries the latest record`() throws {
        let error = try Fixture.decode(APIErrorBody.self, "error-version-conflict")
        #expect(error.code == "WORK_RECORD_VERSION_CONFLICT")
        #expect(error.requestId == "req-test-409")
        let latest = try #require(error.latestResource).decode(as: WorkRecord.self)
        #expect(latest.version == 2)
        #expect(latest.status == .pendingPayment)
    }
}
