import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
@testable import MNSession
import MNTestSupport
import Testing

/// What `StoreContext` tells AppFeature about the account and takes from it: a refused store read, and the account's
/// other stores.
@MainActor
struct StoreContextAccountTests {
    private let refusals = LockIsolated(0)
    private let failure = LockIsolated<AppError?>(nil)

    private func context(memberships: [MembershipSummary]? = nil) -> StoreContext {
        let membership = SampleData.ownerMe.memberships[0]
        let failure = failure
        let context = withDependencies {
            $0.date = .constant(SampleData.serverTime)
            $0.timeZone = TimeZone(identifier: SampleData.timezone) ?? .gmt
            $0.uuid = .incrementing
            $0.boardClient.currentDay = { _ in APIResponse(body: SampleData.currentBusinessDay, storeRevision: 1) }
            $0.boardClient.board = { _, _ in
                APIResponse(body: SampleData.board, storeRevision: 1, weeklyDispatchSettled: true)
            }
            $0.storeClient.catalog = { _ in APIResponse(body: SampleData.catalog, storeRevision: 1) }
            $0.storeClient.details = { _ in APIResponse(body: SampleData.storeDetails, storeRevision: 1) }
            $0.storeClient.members = { _ in
                if let error = failure.value { throw error }
                return APIResponse(body: SampleData.members, storeRevision: 1)
            }
        } operation: {
            StoreContext(membership: membership, memberships: memberships ?? [membership])
        }
        let refusals = refusals
        context.onAccessRefused = { refusals.withValue { $0 += 1 } }
        return context
    }

    /// A manager made an employee meanwhile: the member list answers 403 on the opening read and on every later one.
    @Test func `a refused store read is reported, any other failure is not`() async {
        failure.setValue(AppError(kind: .forbidden, code: "FORBIDDEN"))
        let context = context()
        await context.load()
        #expect(refusals.value == 1)
        await #expect(throws: AppError.self) { try await context.refreshStoreData() }
        #expect(refusals.value == 2)

        failure.setValue(AppError(kind: .network, code: AppError.Code.network))
        await context.load()
        await #expect(throws: AppError.self) { try await context.refreshStoreData() }
        #expect(refusals.value == 2)

        failure.setValue(nil)
        await context.load()
        #expect(context.status.value != nil)
        #expect(refusals.value == 2)
    }

    @Test func `the other stores follow the account`() {
        let open = SampleData.ownerMe.memberships[0]
        var other = open
        other.id = "7b000000-0000-4000-8000-000000000011"
        let context = context(memberships: [open, other])
        #expect(context.otherMemberships == [other])
        context.updateMemberships([open])
        #expect(context.otherMemberships.isEmpty)
    }

    /// The owners' and managers' member list also returns people who left, with another status.
    @Test func `only an active member is current, and everyone is until the list is in`() async {
        let context = context()
        let member = SampleData.members[1]
        #expect(context.isCurrentMember("nobody"))
        await context.load()
        #expect(context.isCurrentMember(member.id))
        #expect(!context.isCurrentMember("nobody"))

        var left = member
        left.status = "INACTIVE"
        context.members = [left]
        #expect(!context.isCurrentMember(member.id))
    }
}
