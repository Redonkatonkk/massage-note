import type { StoreMember } from "./stores.js";
import type { WorkRecord, GiftCardSale } from "./records.js";
import type { RankingExplanation } from "../board.js";

export interface CustomerGenderCounts {
  maleCount: number;
  femaleCount: number;
  unmarkedCount: number;
}

export interface CustomerTypeCounts {
  newCount: number;
  returningCount: number;
  unmarkedCount: number;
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

export interface CashBalancePayment {
  id: string;
  membershipId?: string;
  kind: "DAILY_SETTLEMENT" | "PAYROLL" | "HANDOFF";
  date: string;
  paymentDate?: string;
  name: string | null;
  periodStart: string;
  periodEnd: string;
  amountCents: number;
}

export interface CashBalanceWorkDay {
  membershipId: string;
  name: string;
  businessDate: string;
  expectedCents: number;
  paidCents: number;
  unpaidCents: number;
  deductedCents: number;
  handoffCents: number;
  paymentDates?: Array<{ date: string; amountCents: number }>;
}

export type CashBalancePriorPeriodPayout = Pick<
  CashBalanceWorkDay,
  "membershipId" | "name" | "businessDate" | "paidCents"
> &
  Required<Pick<CashBalanceWorkDay, "paymentDates">>;

export type CashBalanceWorkRecord = Pick<
  WorkRecord,
  | "id"
  | "startAt"
  | "endAt"
  | "storeTimezoneSnapshot"
  | "totalLargeFeeWageCents"
  | "discountedFeePerformanceCents"
  | "actualServiceCollectedCents"
  | "cashTipCents"
  | "cardTipCents"
  | "giftCardTipCents"
> & {
  status: Exclude<WorkRecord["status"], "PLACEHOLDER">;
  dailySettlementEnabled: boolean;
  commissionForSettlementCents: number;
  cashTipForSettlementCents: number;
  serviceSnapshot: { name: string } | null;
  addonSnapshots: Array<{ name: string }>;
};

export interface CashAdjustment {
  id: string;
  businessDate: string;
  amountCents: number;
  note: string | null;
}

export interface CashBalanceBreakdown {
  openingCents: number;
  serviceReceiptsCents: number;
  giftCardReceiptsCents: number;
  retainedTipsCents: number;
  payrollPaidCents: number;
  handoffPaidCents: number;
  adjustmentCents?: number;
  adjustments?: CashAdjustment[];
  payments: CashBalancePayment[];
  workDays?: CashBalanceWorkDay[];
  priorPeriodPayouts?: CashBalancePriorPeriodPayout[];
}

export interface CashBalance {
  enabled: boolean;
  canAdjust?: boolean;
  resetDate: string | null;
  balanceCents: number | null;
  missingClosingDates: string[];
  breakdown?: CashBalanceBreakdown;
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
  statistics: BoardStatistics & {
    customerTypeCounts?: CustomerTypeCounts;
    customerGenderCounts?: CustomerGenderCounts;
    cashBalance?: CashBalance | null;
    cashChangeCents: number | null;
    revenueCents: number;
    totalIncomeCents: number;
    drawerHandoffPayments?: Array<{
      id: string;
      workDate: string;
      recipientName: string | null;
      amountCents: number;
    }>;
    unlistedIncomeRecords?: Array<{
      record: WorkRecord;
      employeeName: string;
      role: BoardRow["membership"]["role"];
    }>;
    recentClosedRevenue: { dayCount: number; averageCents: number } | null;
  };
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
