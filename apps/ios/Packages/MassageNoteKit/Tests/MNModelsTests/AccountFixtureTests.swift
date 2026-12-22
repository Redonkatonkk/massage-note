import Foundation
import MNCore
import MNModels
import MNTestSupport
import Testing

/// Sign-in, `/me`, store access and error bodies (Worker responses, tech spec 5.1–5.3).
struct AccountFixtureTests {
    @Test func `sign in responses`() throws {
        #expect(try Fixture.decode(AccountStatus.self, "auth-account-status") == AccountStatus(exists: true, hasPassword: false))
        #expect(try Fixture.decode(CustomTokenResponse.self, "auth-custom-token").customToken == "test-custom-token")
        let session = try Fixture.decode(AppSessionResponse.self, "auth-app-session")
        #expect(session.uid == "firebase-uid-helen")
        #expect(session.developmentOnly == nil)
        #expect(session.expiresAt == MNJSON.parseDate("2027-01-01T15:00:00.000Z"))
        let development = try Fixture.decode(AppSessionResponse.self, "auth-app-dev-session")
        #expect(development.developmentOnly == true)
        #expect(development.uid == nil)
        #expect(development.expiresAt == session.expiresAt)
    }

    @Test func `me with several memberships`() throws {
        let me = try Fixture.decode(MeResponse.self, "me-multiple-memberships")
        #expect(me.firstName == "Helen")
        #expect(me.memberships.map(\.role) == [.owner, .manager, .unknown])
        #expect(me.memberships[0].store.globalCommissionBps == 6000)
        #expect(me.memberships[0].store.automaticDispatchEnabled == true)
        #expect(me.memberships[1].store.timezone == "America/Chicago")
        #expect(me.memberships[1].store.version == nil)
    }

    @Test func `account changes`() throws {
        #expect(try Fixture.decode(ProfileName.self, "me-profile") == ProfileName(firstName: "Helen", lastName: "Park"))
        #expect(try Fixture.decode(UpdatePasswordResponse.self, "me-password").hasPassword)
        #expect(try Fixture.decode(DeleteAccountResponse.self, "me-deleted").deleted)
    }

    @Test func `store access`() throws {
        let store = try Fixture.decode(StoreAccessTarget.self, "store-resolve-code")
        #expect(store.storeCode == "418203")
        #expect(store.name == "Willow Massage")
        let pending = try Fixture.decode(JoinStoreResponse.self, "join-request-pending")
        #expect(pending.autoMatched == false)
        #expect(pending.status == .pending)
        #expect(pending.requestedDisplayName == "Lily")
        #expect(pending.membership == nil)
        let matched = try Fixture.decode(JoinStoreResponse.self, "join-request-auto-matched")
        #expect(matched.autoMatched)
        #expect(matched.membership?.employmentType == .partTime)
        #expect(matched.membership?.closingImageLocale == .zhCN)
        #expect(matched.membership?.user?.phoneE164 == "+12025550144")
        #expect(matched.status == nil)
    }

    @Test func `error bodies`() throws {
        let owner = try Fixture.decode(APIErrorBody.self, "error-account-owns-store")
        #expect(owner.code == "ACCOUNT_OWNS_STORE")
        let stores = try #require(owner.latestResource).decode(as: AccountOwnedStores.self).stores
        #expect(stores == [AccountOwnedStores.OwnedStore(id: "7a000000-0000-4000-8000-000000000001", name: "Willow Massage", version: 4)])
        let validation = try Fixture.decode(APIErrorBody.self, "error-validation")
        #expect(validation.fieldErrors?["details.endAt"] == ["结束时间不能早于开始时间"])
        #expect(validation.latestResource == nil)
        let quota = try Fixture.decode(APIErrorBody.self, "error-quota-exhausted")
        #expect(quota.resumesAt == "2026-12-19T00:00:00.000Z")
    }
}
