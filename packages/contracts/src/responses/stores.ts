import type { WeeklyDispatchInput } from "../board.js";
import type { DispatchSmsSettings, PayrollPayoutRevision, DispatchRuleId } from "../store.js";
import type { AuditUndoStatus } from "../audit.js";

export type StoreRole = "OWNER" | "MANAGER" | "EMPLOYEE";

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
  user?: null | {
    id: string;
    firstName: string | null;
    lastName: string | null;
    phoneE164?: string;
  };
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
  excludeHighlightedFromDispatch: boolean;
  dispatchRuleId: DispatchRuleId | null;
  availableDispatchRules: DispatchRuleId[];
  dispatchSms?: DispatchSmsSettings | null;
}

export type WeeklyDispatchSchedule = WeeklyDispatchInput;
export type WeeklyDispatchDay = keyof WeeklyDispatchSchedule;
export interface WeeklyDispatchConfig {
  rotationEnabled: boolean;
  businessDate: string;
  boardVersion: number;
  fullTimeOrder: string[] | null;
  savedFullTimeOrder?: string[] | null;
  automaticFullTimeOrder?: string[] | null;
  missingDate: string | null;
  orderReadOnly: boolean;
  version: number;
  effectiveFrom: string | null;
  schedule: WeeklyDispatchSchedule;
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
  { autoMatched: true; membership: StoreMember } | (JoinRequest & { autoMatched: false });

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
  undo?: AuditUndoStatus;
}

export interface AuditLogPage {
  items: AuditLogItem[];
  nextCursor: string | null;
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
