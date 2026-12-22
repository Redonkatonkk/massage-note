import MNCore
import Testing

/// Ported from `packages/domain/test/permission.test.ts`, plus the full role table.
@Suite("店铺角色权限")
struct PermissionTests {
    /// Web case: 员工能修改当天全员记工，但不能修改历史或已日结记录
    @Test
    func `employees write today's records but not history or closed days`() {
        #expect(canWriteWorkRecord(role: .employee, isCurrentBusinessDay: true, isDayClosed: false))
        #expect(!canWriteWorkRecord(role: .employee, isCurrentBusinessDay: false, isDayClosed: false))
        #expect(!canWriteWorkRecord(role: .owner, isCurrentBusinessDay: true, isDayClosed: true))
    }

    /// Web case: 经理有管理权但不能转移拥有者或删除店铺
    @Test
    func `managers manage but cannot transfer ownership or delete the store`() {
        #expect(hasStoreCapability(role: .manager, capability: .payrollManage))
        #expect(!hasStoreCapability(role: .manager, capability: .ownerTransfer))
        #expect(!hasStoreCapability(role: .manager, capability: .storeDelete))
    }

    /// Web case: 员工只能查看自己的历史财务
    @Test
    func `employees read only their own finances`() {
        #expect(canReadEmployeeFinance(role: .employee, actorMembershipID: "amy", targetMembershipID: "amy"))
        #expect(!canReadEmployeeFinance(role: .employee, actorMembershipID: "amy", targetMembershipID: "lisa"))
        #expect(canReadEmployeeFinance(role: .manager, actorMembershipID: "manager", targetMembershipID: "lisa"))
    }

    @Test
    func `each role has exactly the web's capability set; unknown roles have none`() {
        func capabilities(_ role: StoreRole) -> Set<StoreCapability> {
            Set(StoreCapability.allCases.filter { hasStoreCapability(role: role, capability: $0) })
        }
        #expect(capabilities(.employee) == [.workRecordReadTodayAll, .workRecordWriteTodayAll, .financeReadSelf])
        #expect(capabilities(.manager) == Set(StoreCapability.allCases).subtracting([.ownerTransfer, .storeDelete]))
        #expect(capabilities(.owner) == Set(StoreCapability.allCases))
        #expect(capabilities(.unknown).isEmpty)
        #expect(canWriteWorkRecord(role: .manager, isCurrentBusinessDay: false, isDayClosed: false))
        #expect(!canWriteWorkRecord(role: .unknown, isCurrentBusinessDay: true, isDayClosed: false))
    }
}
