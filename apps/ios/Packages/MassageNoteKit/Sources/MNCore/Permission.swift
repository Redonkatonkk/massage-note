/// What a store role may do (`StoreCapability` in `packages/domain/src/permission.ts`).
/// The app uses capabilities only to hide controls; the server checks every request and the app shows
/// its 403 like any other error (tech spec 4.6).
public enum StoreCapability: String, CaseIterable, Sendable {
    case workRecordReadTodayAll = "WORK_RECORD_READ_TODAY_ALL"
    case workRecordWriteTodayAll = "WORK_RECORD_WRITE_TODAY_ALL"
    case workRecordWriteHistory = "WORK_RECORD_WRITE_HISTORY"
    case financeReadSelf = "FINANCE_READ_SELF"
    case financeReadStore = "FINANCE_READ_STORE"
    case catalogManage = "CATALOG_MANAGE"
    case membershipManage = "MEMBERSHIP_MANAGE"
    case dayCloseManage = "DAY_CLOSE_MANAGE"
    case cashSettlementManage = "CASH_SETTLEMENT_MANAGE"
    case expenseManage = "EXPENSE_MANAGE"
    case payrollManage = "PAYROLL_MANAGE"
    case auditReadStore = "AUDIT_READ_STORE"
    case storeSettingsManage = "STORE_SETTINGS_MANAGE"
    case ownerTransfer = "OWNER_TRANSFER"
    case storeDelete = "STORE_DELETE"
}

/// Whether `role` has `capability`. Employees read and write today's records and their own finances;
/// managers add history, finance and store management; owners add transfer and deletion. A role the
/// app does not know (`.unknown`) has none.
public func hasStoreCapability(role: StoreRole, capability: StoreCapability) -> Bool {
    switch role {
    case .owner: ownerCapabilities.contains(capability)
    case .manager: managerCapabilities.contains(capability)
    case .employee: employeeCapabilities.contains(capability)
    case .unknown: false
    }
}

/// Whether the member `actorMembershipID` may read `targetMembershipID`'s finances: always their own,
/// anyone's with `financeReadStore`.
public func canReadEmployeeFinance(role: StoreRole, actorMembershipID: String, targetMembershipID: String) -> Bool {
    actorMembershipID == targetMembershipID || hasStoreCapability(role: role, capability: .financeReadStore)
}

/// Whether `role` may change records of a business day: never once it is closed; today needs
/// `workRecordWriteTodayAll`, other days `workRecordWriteHistory`.
public func canWriteWorkRecord(role: StoreRole, isCurrentBusinessDay: Bool, isDayClosed: Bool) -> Bool {
    if isDayClosed { return false }
    return hasStoreCapability(role: role, capability: isCurrentBusinessDay ? .workRecordWriteTodayAll : .workRecordWriteHistory)
}

private let employeeCapabilities: Set<StoreCapability> = [
    .workRecordReadTodayAll,
    .workRecordWriteTodayAll,
    .financeReadSelf,
]

private let managerCapabilities: Set<StoreCapability> = employeeCapabilities.union([
    .workRecordWriteHistory,
    .financeReadStore,
    .catalogManage,
    .membershipManage,
    .dayCloseManage,
    .cashSettlementManage,
    .payrollManage,
    .expenseManage,
    .auditReadStore,
    .storeSettingsManage,
])

private let ownerCapabilities: Set<StoreCapability> = managerCapabilities.union([
    .ownerTransfer,
    .storeDelete,
])
