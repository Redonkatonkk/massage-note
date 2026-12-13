import type { StoreMember } from "./stores.js";
import type { WorkRecord, GiftCardSale } from "./records.js";
import type { RankingExplanation } from "../board.js";

export interface CustomerTypeCounts { newCount: number; returningCount: number; unmarkedCount: number }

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
