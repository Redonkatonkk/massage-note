import type { StoreRole, StoreMember } from "./stores.js";
import type { ServiceSnapshot, WorkRecord } from "./records.js";
import type { compactFinanceGiftCardSaleFields, compactFinanceRecordFields } from "../finance.js";
import type {
  EmployeeSettlementAmountType,
  EmployeeSettlementPaymentScope,
} from "../employee-settlement.js";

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
  days: Array<
    FinanceTotals & {
      businessDate: string;
      dailyTurnoverCents: number;
      recentClosedRevenue: { averageCents: number; dayCount: number } | null;
      totalIncomeCents: number;
    }
  >;
  balances: EmployeeBalance[];
  /**
   * Confirmed records only, plus the net of handoff splits, as the personal closing counts them. Present when the query
   * names one member (or an employee asks) and leaves payment method, amount type and highlight filter at `ALL`.
   */
  personalIncome?: {
    largeFeeWageCents: number;
    tipCents: number;
    handoffNetCents: number;
    totalIncomeCents: number;
    days: Array<{ businessDate: string; totalIncomeCents: number }>;
  };
}

export interface FinanceDetailsResponse {
  filters: FinanceSummaryResponse["filters"];
  records: Array<
    WorkRecord & {
      employee: { id: string; displayName: string; role: StoreRole };
      selectedLargeFeeWageCents: number;
      selectedTipCents: number;
      selectedEmployeeIncomeCents: number;
      hasCashAndNonCashPayment: boolean;
    }
  >;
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

/** `view=compact`: the same records and sales in the same order, with only the fields the details dialog shows. */
export interface FinanceCompactDetailsResponse {
  filters: FinanceDetailsResponse["filters"];
  records: Array<
    Pick<
      FinanceDetailsResponse["records"][number],
      (typeof compactFinanceRecordFields)[number] | "employee"
    > & {
      serviceSnapshot: Pick<ServiceSnapshot, "shortName"> | null;
    }
  >;
  giftCardSales: Array<
    Pick<
      FinanceDetailsResponse["giftCardSales"][number],
      (typeof compactFinanceGiftCardSaleFields)[number] | "operator"
    >
  >;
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
  confirmation?: {
    payoutChannel: "CASH" | "CHECK" | null;
    dailyCashOnly: boolean;
    fromCashHandoff?: boolean;
  } | null;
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
