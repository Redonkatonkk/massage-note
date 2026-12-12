import type { DispatchRuleId, DispatchSmsSettings, EmployeeSettlementAmountType, EmployeeSettlementPaymentScope, HandoffEarning, PayrollPayoutRevision, RankingExplanation, WeeklyDispatchInput } from "@massage-note/contracts";
import type { StoreRole } from "@massage-note/domain";

export type { EmployeeSettlementPaymentScope } from "@massage-note/contracts";
export type { StoreRole } from "@massage-note/domain";
export type { WorkRecordCustomerType } from "@massage-note/contracts";

export interface CustomerTypeCounts { newCount: number; returningCount: number; unmarkedCount: number }

export interface StoreSummary {
  id: string;
  storeCode: string;
  name: string;
  timezone: string;
  businessCutoffLocal: string;
  globalCommissionBps?: number;
  status: string;
  version?: number;
  automaticDispatchEnabled?: boolean;
}

export interface MembershipSummary {
  id: string;
  role: StoreRole;
  displayName: string;
  isServiceProvider: boolean;
  store: StoreSummary;
}

export interface MeResponse {
  id: string;
  phoneE164: string;
  firstName: string | null;
  lastName: string | null;
  status: string;
  needsProfile: boolean;
  hasPassword: boolean;
  memberships: MembershipSummary[];
}

export interface StoreMember {
  id: string;
  role: StoreRole;
  displayName: string;
  isServiceProvider: boolean;
  employmentType: "FULL_TIME" | "PART_TIME" | null;
  status: string;
  version: number;
  defaultCommissionBps: number | null;
  dailySettlementEnabled?: boolean;
  closingDeliveryEnabled: boolean;
  closingDeliveryPhoneE164: string | null;
  closingImageLocale: "zh_CN" | "en_US" | null;
  deletedAt: string | null;
  user?: null | { id: string; firstName: string | null; lastName: string | null; phoneE164?: string };
}

export interface StoreDetails extends StoreSummary {
  globalCommissionBps: number;
  mondayThursdayAutoDiscountEnabled: boolean;
  mondayThursdayAutoDiscountThresholdCents: number;
  mondayThursdayAutoDiscountAmountCents: number;
  giftCardAutoDiscountEnabled: boolean;
  giftCardAutoDiscountThresholdCents: number;
  giftCardAutoDiscountBps: number;
  cashSettlementEnabled: boolean;
  cashSettlementCycle: "WEEKLY" | "MONTHLY";
  cashResetWeekday: number;
  cashResetMonthDay: number;
  cashResetAmountCents: number;
  payrollPayoutSettings?: PayrollPayoutRevision | null;
  closingDefaultLocale: "zh_CN" | "en_US";
  version: number;
  ownerMembershipId: string | null;
  ownerMembership: null | { id: string; displayName: string; userId: string };
  automaticDispatchEnabled: boolean;
  dispatchRuleId: DispatchRuleId | null;
  availableDispatchRules: DispatchRuleId[];
  dispatchSms?: DispatchSmsSettings | null;
}

export type WeeklyDispatchSchedule = WeeklyDispatchInput;
export type WeeklyDispatchDay = keyof WeeklyDispatchSchedule;
export interface WeeklyDispatchConfig { rotationEnabled: boolean; businessDate: string; boardVersion: number; fullTimeOrder: string[] | null; savedFullTimeOrder?: string[] | null; automaticFullTimeOrder?: string[] | null; missingDate: string | null; orderReadOnly: boolean; version: number; effectiveFrom: string | null; schedule: WeeklyDispatchSchedule; }

export type ClosingDeliveryStatus = "QUEUED" | "CLAIMED" | "SENT" | "FAILED" | "CANCELLED";

export interface MessagesReceiptFields {
  deliveryStatus?: "MISSING" | "PENDING" | "SENT" | "DELIVERED" | "FAILED" | null;
  deliveryMessageGuid?: string | null;
  deliveryErrorCode?: number | null;
  deliveryService?: string | null;
  deliveryCheckedAt?: string | null;
}

export interface ClosingDeliveryItem extends MessagesReceiptFields {
  id: string;
  closingId: string | null;
  membershipId: string;
  kind: "INITIAL" | "RESEND";
  status: ClosingDeliveryStatus;
  recipientPhoneE164: string;
  locale: "zh_CN" | "en_US";
  attemptCount: number;
  lastErrorCode: string | null;
  lastError: string | null;
  sentAt: string | null;
  nextAttemptAt: string;
  createdAt: string;
  updatedAt: string;
  closing: { cycleNo: number; status: string } | null;
  membership: { displayName: string };
}

export interface ClosingDeliveryList {
  deliveries: ClosingDeliveryItem[];
  batchAllowed: boolean;
  batchBlockedReason: string | null;
  agent: null | {
    tokenPrefix: string;
    lastSeenAt: string | null;
    lastStatusJson: null | { messagesAvailable?: boolean; serviceTypes?: string[]; version?: string; lastError?: string | null };
    revokedAt: string | null;
  };
}

export interface EmployeeSettlementRecord {
  id: string; businessDate: string; startAt: string; endAt: string | null;
  serviceName: string; serviceShortName: string;
  addons: Array<{ name: string; shortName: string }>;
  grossFeeBaseCents: number; cashServiceCents: number; cardServiceCents: number;
  giftCardServiceCents: number; nonCashServiceCents: number;
  cashLargeFeeWageCents: number; nonCashLargeFeeWageCents: number;
  cashTipCents: number; cardTipCents: number; giftCardTipCents: number; nonCashTipCents: number;
  cashIncomeCents: number; nonCashIncomeCents: number; totalIncomeCents: number;
}

export interface EmployeeSettlementPreview {
  handoffEarnings?: HandoffEarning[];
  storeId: string; storeName: string; storeTimezone: string;
  dateFrom: string; dateTo: string; paymentScope: EmployeeSettlementPaymentScope; amountType?: EmployeeSettlementAmountType;
  employee: { membershipId: string; displayName: string };
  summary: {
    recordCount: number; cashServiceCents: number; nonCashServiceCents: number;
    cashLargeFeeWageCents: number; nonCashLargeFeeWageCents: number;
    cashTipCents: number; nonCashTipCents: number;
    cashIncomeCents: number; nonCashIncomeCents: number; totalIncomeCents: number;
  };
  records: EmployeeSettlementRecord[];
  generatedAt: string;
  payment?: { unsettledCents: number; fullyConfirmed: boolean; revision: string; payout?: PayrollPayoutTotals };
}

export interface PayrollPayoutTotals {
  cashCents: number;
  checkCents: number;
  dailyCashCents: number;
  legacyCents: number;
  directCents: number;
}

export interface DailyPayrollPayout extends PayrollPayoutTotals {
  revision: string;
}

export type EmployeeSettlementStatement = Omit<EmployeeSettlementPreview, "storeId" | "employee" | "payment"> & { employee: { displayName: string } };
export interface EmployeeSettlementShare { token: string; createdAt: string; expiresAt: string; employeeName: string; dateFrom: string; dateTo: string; totalIncomeCents: number }
export interface SharedEmployeeSettlement { snapshot: EmployeeSettlementStatement; createdAt: string; expiresAt: string }

export interface EmployeeSettlementCalendar {
  membershipId: string;
  month: string;
  days: Array<{ dailySettlementEnabled?: boolean; businessDate: string; hasCash: boolean; hasNonCash: boolean; cashSettled: boolean; nonCashSettled: boolean; cashUnsettledCents: number; nonCashUnsettledCents: number }>;
}

export interface EmployeeSettlementDelivery extends MessagesReceiptFields {
  id: string; membershipId: string | null; periodStart: string; periodEnd: string;
  documentType: "EMPLOYEE_SUMMARY";
  paymentScope: EmployeeSettlementPaymentScope; amountType?: EmployeeSettlementAmountType; status: ClosingDeliveryStatus;
  recipientPhoneE164: string; locale: "zh_CN" | "en_US"; attemptCount: number;
  summarySentAt: string | null; detailSentAt: string | null; sentAt: string | null;
  lastErrorCode: string | null; lastError: string | null;
  createdAt: string; updatedAt: string; membership: { displayName: string } | null;
}

export interface EmployeeSettlementDeliveryList {
  deliveries: EmployeeSettlementDelivery[];
  agent: null | { lastSeenAt: string | null; lastStatusJson: null | { messagesAvailable?: boolean; lastError?: string | null }; revokedAt: string | null };
}

export interface JoinRequest {
  id: string;
  requestedDisplayName: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  version: number;
  createdAt: string;
  user: { id: string; firstName: string | null; lastName: string | null };
}

export type JoinStoreResponse =
  | { autoMatched: true; membership: StoreMember }
  | (JoinRequest & { autoMatched: false });

export interface CommissionHistoryResponse {
  membership: StoreMember;
  defaultHistory: Array<{
    id: string;
    commissionBps: number;
    effectiveFrom: string;
    effectiveTo: string | null;
  }>;
  itemHistory: Array<{
    id: string;
    itemType: "SERVICE" | "ADDON";
    itemId: string;
    commissionBps: number;
    effectiveFrom: string;
    effectiveTo: string | null;
  }>;
}

export interface AuditLogItem {
  id: string;
  source: string;
  action: string;
  entityType: string;
  entityId: string;
  businessDate: string | null;
  beforeJson: unknown;
  afterJson: unknown;
  reason: string | null;
  requestId: string;
  createdAt: string;
  actor: null | { id: string; displayName: string; role: StoreRole };
  undo?: import("@massage-note/contracts").AuditUndoStatus;
}

export interface AuditLogPage {
  items: AuditLogItem[];
  nextCursor: string | null;
}

export interface AiPreview {
  previewId: string;
  operation: "CREATE_WORK_RECORD" | "UPDATE_WORK_RECORD" | "DELETE_WORK_RECORD";
  expiresAt: string;
  target: Record<string, unknown>;
  before: unknown;
  after: Record<string, unknown>;
  warnings: string[];
}

export interface AiMessageResponse {
  conversationId: string;
  answer: string;
  preview?: AiPreview | null;
  context?: { filters: FinanceSummaryResponse["filters"]; totals: FinanceSummaryResponse["totals"] };
  providerConfigured: boolean;
}

export interface ServicePriceOption {
  id: string;
  priceOptionLabel?: string | null;
  durationMinutes: number;
  priceCents: number;
  automaticDiscountAmountCents?: number | null;
  automaticDiscountRateBps?: number | null;
  position: number;
}

export interface ServiceItem {
  id: string;
  position: number;
  fullName: string;
  shortName: string;
  priceOptions: ServicePriceOption[];
  defaultCommissionBps: number | null;
  isEnabled: boolean;
  deletedAt: string | null;
  version: number;
}

export interface AddonItem {
  id: string;
  position: number;
  name: string;
  shortName: string;
  amountCents: number;
  durationMinutes: number | null;
  defaultCommissionBps: number | null;
  isEnabled: boolean;
  deletedAt: string | null;
  version: number;
}

export interface DiscountItem {
  id: string;
  position: number;
  name: string;
  shortName: string;
  amountCents: number;
  rateBps: number | null;
  isEnabled: boolean;
  deletedAt: string | null;
  version: number;
}

export interface CatalogResponse {
  serviceItems: ServiceItem[];
  addonItems: AddonItem[];
  discountItems: DiscountItem[];
}

export interface ServiceSnapshot {
  sourceServiceItemId: string | null;
  sourceServicePriceOptionId?: string | null;
  priceOptionLabel?: string | null;
  catalogPriceCents?: number | null;
  isCustom: boolean;
  name: string;
  shortName: string;
  amountCents: number;
  durationMinutes: number;
  automaticDiscountAmountCents?: number | null;
  automaticDiscountRateBps?: number | null;
  commissionBps: number;
  commissionSource: string;
  wageCents: number;
}

export interface AddonSnapshot {
  id: string;
  sourceAddonItemId: string | null;
  isCustom: boolean;
  name: string;
  shortName: string;
  amountCents: number;
  durationMinutes: number | null;
  commissionBps: number;
  commissionSource: string;
  wageCents: number;
  position: number;
}

export interface DiscountSnapshot {
  rateBps?: number | null;
  id: string;
  sourceDiscountItemId: string | null;
  isCustom: boolean;
  isAutomatic: boolean;
  name: string;
  amountCents: number;
  position: number;
}

export interface WorkRecord {
  // Optional for cached responses and portfolio snapshots created before 1.57.
  customerType?: import("@massage-note/contracts").WorkRecordCustomerType | null;
  id: string;
  employeeMembershipId: string;
  businessDate: string;
  storeTimezoneSnapshot: string;
  businessCutoffSnapshot: string;
  startAt: string;
  endAt: string | null;
  actualDurationMinutes: number | null;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "PLACEHOLDER";
  mainServiceAmountCents: number;
  addonTotalCents: number;
  grossFeeBaseCents: number;
  discountTotalCents: number;
  discountedFeePerformanceCents: number;
  handoffRecipientMembershipId?: string | null;
  handoffAmountCents?: number | null;
  handoffPaidBusinessDate?: string | null;
  handoffFromDrawer?: boolean | null;
  cashServiceCents: number | null;
  cardServiceCents: number | null;
  giftCardSerialNumber: string | null;
  giftCardIsOnline?: boolean;
  giftCardServiceCents: number | null;
  cashTipCents: number | null;
  cardTipCents: number | null;
  giftCardTipCents: number | null;
  totalTipCents: number | null;
  actualServiceCollectedCents: number | null;
  customerTotalPaidCents: number | null;
  paymentDifferenceCents: number | null;
  mainServiceWageCents: number;
  addonWageCents: number;
  totalLargeFeeWageCents: number;
  employeeTotalIncomeCents: number | null;
  tipSettledManualFlag: boolean;
  largeFeeSettledManualFlag: boolean;
  automaticDiscountSuppressed: boolean;
  isHighlighted: boolean;
  isDispatchExcluded: boolean;
  note: string;
  version: number;
  deletedAt: string | null;
  serviceSnapshot: ServiceSnapshot | null;
  addonSnapshots: AddonSnapshot[];
  discountSnapshots: DiscountSnapshot[];
  payment: {
    cashServiceCents: number;
    cardServiceCents: number;
    giftCardSerialNumber: string | null;
    giftCardIsOnline?: boolean;
    giftCardServiceCents: number;
    cashTipCents: number;
    cardTipCents: number;
    giftCardTipCents: number;
  } | null;
}

export interface GiftCardSale {
  isOnline?: boolean;
  id: string;
  businessDate: string;
  serialNumber: string;
  faceValueCents: number;
  discountThresholdCents: number;
  discountRateBps: number;
  discountCents: number;
  cashCents: number;
  cardCents: number;
  amountCents: number;
  operatorMembershipId: string;
  operator: Pick<StoreMember, "id" | "displayName" | "role" | "status">;
  version: number;
  deletedAt: string | null;
  deletedBy: string | null;
  deleteReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GiftCardUsageRecord {
  id: string;
  businessDate: string;
  startAt: string;
  serviceShortName: string | null;
  employee: { id: string; displayName: string };
  serviceCents: number;
  tipCents: number;
  amountCents: number;
}

export interface GiftCardLedgerSale extends GiftCardSale {
  usageRecords: GiftCardUsageRecord[];
}

export interface OnlineGiftCardAccount {
  username: string;
  sales: GiftCardSale[];
  usageRecords: GiftCardUsageRecord[];
}

export interface GiftCardLedgerResponse {
  onlineAccounts?: OnlineGiftCardAccount[];
  nextSerialNumber: string;
  sales: GiftCardLedgerSale[];
  legacyUsages: Array<{ serialNumber: string; usageRecords: GiftCardUsageRecord[] }>;
}

export type DeletedGiftCardSale = GiftCardSale;

export interface DeletedWorkRecord extends WorkRecord {
  employee: { id: string; displayName: string; role: StoreRole; isServiceProvider: boolean };
  deletedBy: string | null;
  deleteReason: string | null;
}

export interface BoardStatistics {
  recordCount: number;
  grossFeeBaseCents: number;
  discountTotalCents: number;
  discountedFeePerformanceCents: number;
  totalTipCents: number;
  totalLargeFeeWageCents: number;
  employeeIncomeCents: number;
  giftCardSaleCount: number;
  giftCardCashCents: number;
  giftCardCardCents: number;
  giftCardSalesAmountCents: number;
  giftCardRedemptionCents: number;
  storeIncomeCents: number;
}

export interface Shift {
  id: string;
  membershipId: string;
  clockInAt: string;
  clockOutAt: string | null;
  version: number;
}

export interface BoardRow {
  id: string;
  membershipId: string;
  position: string | number;
  isHidden: boolean;
  cashSettled?: boolean;
  cashUnsettled?: boolean;
  version: number;
  membership: Pick<
    StoreMember,
    "id" | "displayName" | "role" | "isServiceProvider" | "status" | "employmentType"
  >;
  shifts: Shift[];
  workRecords: WorkRecord[];
  statistics: BoardStatistics;
}

export interface CashBalance {
  enabled: boolean;
  resetDate: string | null;
  balanceCents: number | null;
  missingClosingDates: string[];
}

export interface BoardResponse {
  id: string | null;
  storeId: string;
  businessDate: string;
  version: number;
  isClosed: boolean;
  rows: BoardRow[];
  giftCardSales: GiftCardSale[];
  nextGiftCardSerialNumber: string;
  statistics: BoardStatistics & { customerTypeCounts?: CustomerTypeCounts; cashBalance?: CashBalance | null; cashChangeCents: number | null; revenueCents: number; totalIncomeCents: number; recentClosedRevenue: { dayCount: number; averageCents: number } | null };
  ranking: {
    enabled: boolean;
    rankedAt: string | null;
    explanation: RankingExplanation | null;
  };
}

export interface CurrentBusinessDay {
  businessDate: string;
  timezone: string;
  businessCutoffLocal: string;
  serverTime: string;
}

export interface FinanceTotals {
  itemCount: number;
  recordCount: number;
  incompleteRecordCount: number;
  giftCardSaleCount: number;
  mainServiceAmountCents: number;
  addonTotalCents: number;
  grossFeeBaseCents: number;
  discountTotalCents: number;
  discountedFeePerformanceCents: number;
  actualServiceCollectedCents: number;
  cashServiceCents: number;
  cardServiceCents: number;
  giftCardServiceCents: number;
  cashTipCents: number;
  cardTipCents: number;
  giftCardTipCents: number;
  totalTipCents: number;
  customerTotalPaidCents: number;
  giftCardSaleCashCents: number;
  giftCardSaleCardCents: number;
  giftCardSalesAmountCents: number;
  giftCardRedemptionCents: number;
  storeIncomeCents: number;
  totalLargeFeeWageCents: number;
  employeeIncomeCents: number;
  cashAcquiredServiceWageCents: number;
}

export interface EmployeeBalance {
  membershipId: string;
  displayName: string;
  role: StoreRole;
  excludedOwner: boolean;
  cumulativeEmployeeIncomeCents: number;
  settledCashAcquiredCents: number;
  payrollPaidCents: number;
  rawBalanceCents: number;
  employerOwesCents: number;
  overpaidCents: number;
}

export interface FinanceSummaryResponse {
  filters: {
    dateFrom: string;
    dateTo: string;
    membershipIds: string[];
    paymentMethod: "ALL" | "CASH" | "NON_CASH";
    amountType: "ALL" | "SERVICE" | "TIP";
    highlightFilter: "ALL" | "ONLY_HIGHLIGHTED" | "EXCLUDE_HIGHLIGHTED";
  };
  serviceAverages?: {
    dailyVisits: number;
    durationMinutes: number | null;
    unitPriceCents: number | null;
    incomePerOrderCents: number | null;
  };
  totals: FinanceTotals & {
    totalTurnoverCents: number;
    averageRevenueCents: number | null;
    averageRevenueDayCount: number;
    ownerWorkerIncomeCents: number;
    managerWorkerIncomeCents: number;
    giftCardNetIncomeCents: number;
    creditCardFeeCents: number;
    totalIncomeCents: number;
    payrollPaidWithinRangeCents: number;
    settledCashAcquiredWithinRangeCents: number;
    employerOwesCents: number;
    overpaidCents: number;
  };
  employees: Array<
    FinanceTotals & {
      membershipId: string;
      displayName: string;
      role: StoreRole;
      defaultCommissionBps: number | null;
      hasDifferentItemCommission: boolean;
    }
  >;
  days: Array<FinanceTotals & { businessDate: string; dailyTurnoverCents: number; recentClosedRevenue: { averageCents: number; dayCount: number } | null; totalIncomeCents: number }>;
  balances: EmployeeBalance[];
}

export interface FinanceDetailsResponse {
  filters: FinanceSummaryResponse["filters"];
  records: Array<WorkRecord & {
    employee: { id: string; displayName: string; role: StoreRole };
    selectedLargeFeeWageCents: number;
    selectedTipCents: number;
    selectedEmployeeIncomeCents: number;
    hasCashAndNonCashPayment: boolean;
  }>;
  giftCardSales: Array<{
    isOnline?: boolean;
    id: string;
    businessDate: string;
    serialNumber: string;
    faceValueCents: number;
    discountCents: number;
    cashCents: number;
    cardCents: number;
    amountCents: number;
    operator: { id: string; displayName: string; role: StoreRole };
  }>;
}

export interface CashSettlementRow {
  payout?: DailyPayrollPayout;
  dailySettlementEnabled?: boolean;
  dailySettlementPayoutCents?: number;
  additionalServiceWagePaidCents?: number;
  nonCashTipPaidCents?: number;
  membershipId: string;
  displayName: string;
  role: StoreRole;
  cashServiceCents: number;
  cashTipCents: number;
  cashReceivedCents: number;
  cashAllocatedServiceWageCents: number;
  cashAcquiredServiceWageCents: number;
  cashWageShortfallCents: number;
  cashRetainedCents: number;
  cashToSubmitToStoreCents: number;
  status: "UNSETTLED" | "SETTLED";
  note: string;
  settledBy: string | null;
  settledByDisplayName: string | null;
  settledAt: string | null;
  version: number;
  settlementId: string | null;
}

export interface CashSettlementResponse {
  storeId: string;
  businessDate: string;
  rows: CashSettlementRow[];
}

export interface ClosingWarning {
  code: string;
  labelZh: string;
  blocking?: boolean;
  count: number;
  recordIds: string[];
}

export interface ClosingTotals {
  cashChangeCents?: number;
  itemCount: number;
  recordCount: number;
  grossFeeBaseCents: number;
  discountTotalCents: number;
  discountedFeePerformanceCents: number;
  totalTipCents: number;
  customerTotalPaidCents: number;
  totalLargeFeeWageCents: number;
  employeeIncomeCents: number;
  incompleteRecordCount: number;
  giftCardSaleCount: number;
  giftCardSaleCashCents: number;
  giftCardSaleCardCents: number;
  giftCardSalesAmountCents: number;
  giftCardRedemptionCents: number;
  storeIncomeCents: number;
}

export interface ClosingEmployeeTotals extends Omit<ClosingTotals,
  | "cashChangeCents"
  | "itemCount"
  | "giftCardSaleCount"
  | "giftCardSaleCashCents"
  | "giftCardSaleCardCents"
  | "giftCardSalesAmountCents"
  | "giftCardRedemptionCents"
  | "storeIncomeCents"
> {
  handoffEarnings?: HandoffEarning[];
  membershipId: string;
  displayName: string;
  role: StoreRole;
  cashToSubmitToStoreCents: number;
  cashLargeFeeDividendCents: number;
  cashTipDividendCents: number;
  cardLargeFeeDividendCents: number;
  cardTipDividendCents: number;
}

export interface ActiveClosingSummary {
  id: string;
  cycleNo: number;
  status: string;
  isForced: boolean;
  version: number;
  closedAt: string;
}

export interface ClosingPreview {
  storeId: string;
  businessDate: string;
  isClosed: boolean;
  activeClosing: ActiveClosingSummary | null;
  hasWarnings: boolean;
  warningCount: number;
  warnings: ClosingWarning[];
  employees: ClosingEmployeeTotals[];
  storeTotals: ClosingTotals;
}

export interface EmployeeClosingPreview {
  handoffEarnings?: HandoffEarning[];
  payout?: DailyPayrollPayout & { legacyDailyCashCents: number; cashHandoffCents: number };
  dailySettlementEnabled?: boolean;
  dailySettlementPayoutCents?: number;
  cashSettlement: { dailySettlementEnabled?: boolean; status: "SETTLED" | "UNSETTLED"; version: number; settledAt: string | null };
  storeId: string;
  storeName: string;
  storeTimezone: string;
  businessDate: string;
  isClosed: boolean;
  activeClosing: ActiveClosingSummary | null;
  hasWarnings: boolean;
  warningCount: number;
  warnings: ClosingWarning[];
  employee: ClosingEmployeeTotals & {
    confirmedLargeFeeWageCents: number;
    confirmedTipWageCents: number;
    confirmedIncomeCents: number;
  };
  records: EmployeeClosingRecord[];
}

export interface EmployeeClosingRecord {
  serviceSelected?: boolean;
  isHighlighted?: boolean;
  discountTotalCents?: number;
  id: string;
  status: "PENDING_PAYMENT" | "CONFIRMED";
  startAt: string;
  endAt: string | null;
  serviceName: string;
  serviceShortName: string;
  addons: Array<{ name: string; shortName: string }>;
  grossFeeBaseCents: number;
  cashServiceCents: number | null;
  cardServiceCents: number | null;
  giftCardServiceCents: number | null;
  cashTipCents: number | null;
  cardTipCents: number | null;
  giftCardTipCents: number | null;
  totalLargeFeeWageCents: number;
  totalTipCents: number | null;
  employeeIncomeCents: number | null;
}

export interface PayrollSettlement {
  id: string;
  membershipId: string;
  settlementDate: string;
  periodStart: string;
  periodEnd: string;
  serviceWageCents: number;
  cashTipCents: number;
  cardTipCents: number;
  adjustmentCents: number;
  totalPaidCents: number;
  paymentMethod: "CASH" | "CARD" | "CHECK" | "ZELLE" | "OTHER";
  paymentScope: EmployeeSettlementPaymentScope | null;
  confirmation?: { payoutChannel: "CASH" | "CHECK" | null; dailyCashOnly: boolean; fromCashHandoff?: boolean } | null;
  amountType?: EmployeeSettlementAmountType;
  note: string;
  createdBy: string;
  updatedBy: string;
  createdByDisplayName: string;
  updatedByDisplayName: string;
  historyChangedAfterSettlement: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
  deletedAt: string | null;
  deleteReason: string | null;
  membership: Pick<StoreMember, "id" | "displayName" | "role" | "status">;
}

export interface WorkBotAlias {
  id: string;
  alias: string;
  aliasNormalized: string;
  serviceItemId: string;
  durationMinutes: number;
  isEnabled: boolean;
  version: number;
  serviceItem: {
    id: string;
    fullName: string;
    shortName: string;
    isEnabled: boolean;
    deletedAt: string | null;
    priceOptions: Array<{ id: string; durationMinutes: number; priceCents: number }>;
  };
}

export interface WorkBotMemberBinding {
  id: string;
  senderId: string;
  membershipId: string;
  activeWorkRecordId: string | null;
  verifiedAt: string | null;
  version: number;
  updatedAt: string;
  membership: { id: string; displayName: string; status: string };
  activeWorkRecord: null | { id: string; startAt: string; endAt: string | null; status: string };
}

export interface WorkBotGroupBinding {
  id: string;
  platform: string;
  botId: string;
  groupId: string;
  version: number;
  updatedAt: string;
  memberBindings: WorkBotMemberBinding[];
}

export interface WorkBotOperation {
  id: string;
  senderId: string;
  intent: string;
  outcome: string;
  rawText: string;
  reply: string;
  errorCode: string | null;
  occurredAt: string;
  createdAt: string;
  workRecord: null | { id: string; businessDate: string };
}

export interface WorkBotSettings {
  instructions: string;
  instructionsVersion: number;
  groups: WorkBotGroupBinding[];
  aliases: WorkBotAlias[];
  operations: WorkBotOperation[];
}
