import type { StoreRole } from "./stores.js";
import type {
  EmployeeSettlementAmountType,
  EmployeeSettlementPaymentScope,
} from "../employee-settlement.js";
import type { HandoffEarning } from "../work-record.js";
import type { DailySnapshotMonthToDate } from "../daily-snapshot.js";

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
    lastStatusJson: null | {
      messagesAvailable?: boolean;
      serviceTypes?: string[];
      version?: string;
      lastError?: string | null;
    };
    revokedAt: string | null;
  };
}

export interface EmployeeSettlementRecord {
  id: string;
  businessDate: string;
  startAt: string;
  endAt: string | null;
  serviceName: string;
  serviceShortName: string;
  addons: Array<{ name: string; shortName: string }>;
  grossFeeBaseCents: number;
  cashServiceCents: number;
  cardServiceCents: number;
  giftCardServiceCents: number;
  nonCashServiceCents: number;
  cashLargeFeeWageCents: number;
  nonCashLargeFeeWageCents: number;
  cashTipCents: number;
  cardTipCents: number;
  giftCardTipCents: number;
  nonCashTipCents: number;
  cashIncomeCents: number;
  nonCashIncomeCents: number;
  totalIncomeCents: number;
}

export interface EmployeeSettlementPreview {
  handoffEarnings?: HandoffEarning[];
  storeId: string;
  storeName: string;
  storeTimezone: string;
  dateFrom: string;
  dateTo: string;
  paymentScope: EmployeeSettlementPaymentScope;
  amountType?: EmployeeSettlementAmountType;
  employee: { membershipId: string; displayName: string };
  summary: {
    recordCount: number;
    cashServiceCents: number;
    nonCashServiceCents: number;
    cashLargeFeeWageCents: number;
    nonCashLargeFeeWageCents: number;
    cashTipCents: number;
    nonCashTipCents: number;
    cashIncomeCents: number;
    nonCashIncomeCents: number;
    totalIncomeCents: number;
  };
  records: EmployeeSettlementRecord[];
  generatedAt: string;
  payment?: {
    unsettledCents: number;
    fullyConfirmed: boolean;
    revision: string;
    payout?: PayrollPayoutTotals;
  };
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

export type EmployeeSettlementStatement = Omit<
  EmployeeSettlementPreview,
  "storeId" | "employee" | "payment"
> & { employee: { displayName: string } };
export interface EmployeeSettlementShare {
  token: string;
  createdAt: string;
  expiresAt: string;
  employeeName: string;
  dateFrom: string;
  dateTo: string;
  totalIncomeCents: number;
}
export interface SharedEmployeeSettlement {
  snapshot: EmployeeSettlementStatement;
  createdAt: string;
  expiresAt: string;
}

export interface EmployeeSettlementCalendar {
  membershipId: string;
  month: string;
  days: Array<{
    dailySettlementEnabled?: boolean;
    businessDate: string;
    hasCash: boolean;
    hasNonCash: boolean;
    cashSettled: boolean;
    nonCashSettled: boolean;
    cashUnsettledCents: number;
    nonCashUnsettledCents: number;
  }>;
}

export interface EmployeeSettlementDelivery extends MessagesReceiptFields {
  id: string;
  membershipId: string | null;
  periodStart: string;
  periodEnd: string;
  documentType: "EMPLOYEE_SUMMARY";
  paymentScope: EmployeeSettlementPaymentScope;
  amountType?: EmployeeSettlementAmountType;
  status: ClosingDeliveryStatus;
  recipientPhoneE164: string;
  locale: "zh_CN" | "en_US";
  attemptCount: number;
  summarySentAt: string | null;
  detailSentAt: string | null;
  sentAt: string | null;
  lastErrorCode: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  membership: { displayName: string } | null;
}

export interface EmployeeSettlementDeliveryList {
  deliveries: EmployeeSettlementDelivery[];
  agent: null | {
    lastSeenAt: string | null;
    lastStatusJson: null | { messagesAvailable?: boolean; lastError?: string | null };
    revokedAt: string | null;
  };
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

export interface ClosingEmployeeTotals extends Omit<
  ClosingTotals,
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
  /** Confirmed income from the first of the month through `businessDate`, counted like `employee.confirmedIncomeCents`. */
  monthToDate?: DailySnapshotMonthToDate;
  handoffEarnings?: HandoffEarning[];
  payout?: DailyPayrollPayout & { legacyDailyCashCents: number; cashHandoffCents: number };
  dailySettlementEnabled?: boolean;
  dailySettlementPayoutCents?: number;
  cashSettlement: {
    settledCashCents?: number;
    dailySettlementEnabled?: boolean;
    status: "SETTLED" | "UNSETTLED";
    version: number;
    settledAt: string | null;
  };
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
