import Dependencies
@testable import FeatureStoreAccess
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSharedUI
import MNStrings
import MNTestSupport
import Testing

/// `JoinStoreModel` (tech spec 9.3): the code lookup, the join request as a write (tech spec 7.6), the approval check
/// and the root screen's sign-out. Cases follow apps/web/app/profile/profile-stores.test.tsx.
struct JoinStoreModelTests {
    /// What the fakes saw, in order: `resolve <code>`, `join <store> <name>`, `signOutRequest`, `reload`,
    /// `switch <store>`, `signOut <notice>`.
    let events = LockIsolated<[String]>([])
    let joinKeys = LockIsolated<[IdempotencyKey]>([])
    let resolveResults = LockIsolated<[Result<StoreAccessTarget, AppError>]>([])
    let joinResults = LockIsolated<[Result<JoinStoreResponse, AppError>]>([])
    /// What `appActions.reloadAccount()` returns; nil is a failed read.
    let account = LockIsolated<MeResponse?>(nil)
    let signOutFails = LockIsolated(false)
    let toasts = ToastCenter()

    nonisolated static let target = StoreAccessTarget(id: SampleData.ID.store, storeCode: "418203", name: "Willow Massage")
    nonisolated static let pending = JoinStoreResponse(autoMatched: false, requestedDisplayName: "Grace", status: .pending)

    func model(isRoot: Bool = true, name: String = "Grace", step: JoinStoreStep = .enterCode) -> JoinStoreModel {
        let model = withDependencies {
            $0.uuid = .incrementing
            $0.storeClient.resolveCode = { [events, resolveResults] code in
                events.withValue { $0.append("resolve \(code)") }
                switch resolveResults.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) {
                case let .failure(error): throw error
                case let .success(target): return target
                case nil: return Self.target
                }
            }
            $0.storeClient.requestJoin = { [events, joinKeys, joinResults] storeID, input, key in
                events.withValue { $0.append("join \(storeID) \(input.displayName)") }
                joinKeys.withValue { $0.append(key) }
                switch joinResults.withValue({ $0.isEmpty ? nil : $0.removeFirst() }) {
                case let .failure(error): throw error
                case let .success(response): return response
                case nil: return Self.pending
                }
            }
            $0.accountClient.signOut = { [events, signOutFails] _ in
                events.withValue { $0.append("signOutRequest") }
                if signOutFails.value { throw AppError(kind: .network, code: AppError.Code.network) }
            }
        } operation: {
            JoinStoreModel(defaultDisplayName: name, isRoot: isRoot, step: step)
        }
        model.appActions = AppActions(
            reloadAccount: { [events, account] in
                events.withValue { $0.append("reload") }
                return account.value
            },
            switchStore: { [events] storeID in events.withValue { $0.append("switch \(storeID)") } },
            signOut: { [events] notice in events.withValue { $0.append("signOut \(notice ?? "nil")") } },
        )
        model.toasts = toasts
        return model
    }

    /// A model on the confirm step for `Self.target`, reached through a lookup.
    func confirming(name: String = "Grace") async -> JoinStoreModel {
        let model = model(name: name)
        model.code = "418203"
        await model.findStore()
        events.setValue([])
        return model
    }

    nonisolated static let network = AppError(kind: .network, code: AppError.Code.network)
    nonisolated static let notFound = AppError(kind: .unknown, code: "STORE_CODE_NOT_FOUND", message: "没有找到这个店铺代码")

    @Test func `the no-store page's privacy policy opens on the site root`() {
        #expect(PrivacyPolicyLink.url(site: model().siteURL).absoluteString == "https://example.test/privacy")
    }

    // MARK: - Code lookup

    @Test func `the page starts at the code with the first name prefilled`() {
        let model = model(name: "Grace")
        #expect(model.step == .enterCode)
        #expect(model.code.isEmpty)
        #expect(model.displayName == "Grace")
        #expect(!model.isBusy)
    }

    @Test func `typed code keeps six digits`() {
        let model = model()
        model.code = "41-8203 9"
        model.codeEdited()
        #expect(model.code == "418203")
    }

    @Test func `a code that is not six digits is refused under the field without a request`() async {
        let model = model()
        model.code = "41820"
        await model.findStore()
        #expect(model.errorMessage(for: .code) == tr("店铺代码必须是 6 位数字"))
        #expect(model.step == .enterCode)
        #expect(events.value.isEmpty)
    }

    @Test func `a found code shows the store to check`() async {
        let model = model()
        model.code = "418203"
        await model.findStore()
        #expect(events.value == ["resolve 418203"])
        #expect(model.step == .confirm(Self.target))
        #expect(model.error == nil)
        #expect(!model.isBusy)
    }

    @Test func `an unknown code shows the server's message under the field and stays editable`() async {
        let model = model()
        resolveResults.setValue([.failure(Self.notFound)])
        model.code = "000000"
        await model.findStore()
        #expect(model.errorMessage(for: .code) == "没有找到这个店铺代码")
        #expect(model.errorMessage(for: .form) == nil)
        #expect(model.step == .enterCode)

        model.code = "418203"
        model.codeEdited()
        #expect(model.error == nil)
        await model.findStore()
        #expect(model.step == .confirm(Self.target))
    }

    @Test func `a failed lookup for another reason shows above the button and the button tries again`() async {
        let model = model()
        resolveResults.setValue([.failure(Self.network)])
        model.code = "418203"
        await model.findStore()
        #expect(model.errorMessage(for: .form) == Self.network.displayMessage)
        #expect(model.errorMessage(for: .code) == nil)
        #expect(model.step == .enterCode)

        await model.findStore()
        #expect(events.value == ["resolve 418203", "resolve 418203"])
        #expect(model.step == .confirm(Self.target))
    }

    @Test func `changing the code goes back to the field and keeps what was typed`() async {
        let model = await confirming()
        model.changeCode()
        #expect(model.step == .enterCode)
        #expect(model.code == "418203")
    }

    // MARK: - Join request

    @Test func `an empty display name is refused under the field without a request`() async {
        let model = await confirming()
        model.displayName = "   "
        await model.submitJoin()
        #expect(model.errorMessage(for: .displayName) == tr("店内显示名称不能为空"))
        #expect(events.value.isEmpty)
    }

    @Test func `an automatic match sends the trimmed name and opens the store`() async throws {
        let model = await confirming()
        try joinResults.setValue([.success(Fixture.decode(JoinStoreResponse.self, "join-request-auto-matched"))])
        model.displayName = " Grace Wu "
        await model.submitJoin()
        #expect(events.value == ["join \(SampleData.ID.store) Grace Wu", "switch \(SampleData.ID.store)"])
        #expect(model.step == .joined(Self.target))
        #expect(!model.isBusy)
    }

    @Test func `a request that needs approval waits without opening anything`() async throws {
        let model = await confirming()
        try joinResults.setValue([.success(Fixture.decode(JoinStoreResponse.self, "join-request-pending"))])
        await model.submitJoin()
        #expect(events.value == ["join \(SampleData.ID.store) Grace"])
        #expect(model.step == .waiting(Self.target))
    }

    @Test func `an unconfirmed request offers a retry with the same key`() async {
        let model = await confirming()
        joinResults.setValue([.failure(Self.network)])
        await model.submitJoin()
        #expect(model.step == .confirm(Self.target))
        #expect(model.errorMessage(for: .form) == tr("网络不稳定，结果未确认"))
        #expect(model.offersRetry)

        await model.submitJoin()
        #expect(joinKeys.value.count == 2)
        #expect(joinKeys.value[0] == joinKeys.value[1])
        #expect(model.step == .waiting(Self.target))
        #expect(!model.offersRetry)
    }

    @Test func `a name changed after an unconfirmed request is sent with a new key`() async {
        let model = await confirming()
        joinResults.setValue([.failure(AppError(kind: .server, code: "INTERNAL_ERROR", message: "系统暂时出现问题"))])
        await model.submitJoin()
        #expect(model.offersRetry)

        model.displayName = "Grace Wu"
        model.displayNameEdited()
        #expect(!model.offersRetry)
        #expect(model.errorMessage(for: .form) == tr("网络不稳定，结果未确认"))
        await model.submitJoin()
        #expect(joinKeys.value.count == 2)
        #expect(joinKeys.value[0] != joinKeys.value[1])
    }

    @Test func `a refused name shows under its field and the corrected request gets a new key`() async {
        let model = await confirming()
        joinResults.setValue([.failure(AppError(
            kind: .validation,
            code: "VALIDATION_FAILED",
            message: "店内显示名称不能为空",
            fieldErrors: ["displayName": ["店内显示名称不能为空"]],
        ))])
        await model.submitJoin()
        #expect(model.errorMessage(for: .displayName) == "店内显示名称不能为空")
        #expect(model.step == .confirm(Self.target))
        #expect(toasts.current == nil)

        model.displayName = "Grace Wu"
        model.displayNameEdited()
        #expect(model.error == nil)
        await model.submitJoin()
        #expect(joinKeys.value[0] != joinKeys.value[1])
    }

    @Test func `another refusal is a toast and the form stays`() async {
        let model = await confirming()
        let refusal = AppError(kind: .unknown, code: "STORE_NOT_FOUND", message: "店铺不存在或已停用")
        joinResults.setValue([.failure(refusal)])
        await model.submitJoin()
        #expect(toasts.current?.message == "店铺不存在或已停用")
        #expect(toasts.current?.style == .error)
        #expect(model.step == .confirm(Self.target))
        #expect(model.displayName == "Grace")
        #expect(!events.value.contains { $0.hasPrefix("switch") })
    }

    @Test func `a 409 for an existing member opens the store instead of asking again`() async {
        let model = await confirming()
        joinResults.setValue([.failure(AppError(kind: .conflict, code: "ALREADY_STORE_MEMBER", message: "你已经是这家店的成员"))])
        await model.submitJoin()
        #expect(toasts.current?.message == "你已经是这家店的成员")
        #expect(events.value == ["join \(SampleData.ID.store) Grace", "switch \(SampleData.ID.store)"])
        #expect(model.step == .joined(Self.target))
    }

    @Test func `each store looked up opens a new form with its own key`() async {
        let model = await confirming()
        await model.submitJoin()
        model.changeCode()
        await model.findStore()
        await model.submitJoin()
        #expect(joinKeys.value.count == 2)
        #expect(joinKeys.value[0] != joinKeys.value[1])
    }

    // MARK: - Approval

    @Test func `an approved request opens the store`() async {
        let model = model(step: .waiting(Self.target))
        account.setValue(SampleData.employeeMe)
        await model.checkApproval()
        #expect(events.value == ["reload", "switch \(SampleData.ID.store)"])
        #expect(model.step == .joined(Self.target))
        #expect(model.approvalNotice == nil)
        #expect(!model.isBusy)
    }

    @Test func `a request not approved yet says so and keeps waiting`() async {
        let model = model(step: .waiting(Self.target))
        account.setValue(MeResponse(
            id: SampleData.ID.graceUser,
            phoneE164: "+12025550144",
            firstName: "Grace",
            status: "ACTIVE",
            needsProfile: false,
            hasPassword: true,
        ))
        await model.checkApproval()
        #expect(events.value == ["reload"])
        #expect(model.step == .waiting(Self.target))
        #expect(model.approvalNotice == tr("还没有通过审批，请稍后再检查。"))

        await model.checkApproval()
        #expect(events.value == ["reload", "reload"])
    }

    @Test func `a failed account read leaves the page as it was`() async {
        let model = model(step: .waiting(Self.target))
        await model.checkApproval()
        #expect(events.value == ["reload"])
        #expect(model.step == .waiting(Self.target))
        #expect(model.approvalNotice == nil)
    }

    @Test func `the joined step opens the store again`() async {
        let model = model(step: .joined(Self.target))
        await model.enterStore()
        #expect(events.value == ["switch \(SampleData.ID.store)"])
    }

    // MARK: - Sign-out

    @Test(arguments: [false, true])
    func `sign-out ends the server session, then signs out locally even when that request fails`(fails: Bool) async {
        signOutFails.setValue(fails)
        let model = model(isRoot: true)
        await model.signOut()
        #expect(events.value == ["signOutRequest", "signOut nil"])
        #expect(!model.isBusy)
    }

    @Test func `the page pushed from Profile has no sign-out`() async {
        let model = model(isRoot: false)
        await model.signOut()
        #expect(events.value.isEmpty)
    }
}
