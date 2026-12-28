import type { StoreRole, StoreMember } from "./stores.js";
import type { WorkRecordCustomerGender, WorkRecordCustomerType } from "../work-record.js";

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
  customerType?: WorkRecordCustomerType | null;
  customerGender?: WorkRecordCustomerGender | null;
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
    cashServiceCents: number | null;
    cardServiceCents: number | null;
    giftCardSerialNumber: string | null;
    giftCardIsOnline?: boolean;
    giftCardServiceCents: number | null;
    cashTipCents: number | null;
    cardTipCents: number | null;
    giftCardTipCents: number | null;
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
  /** Service start, kept for older clients. */
  startAt: string;
  usedAt: string | null;
  storeTimezoneSnapshot: string;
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
