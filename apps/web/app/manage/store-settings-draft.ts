import type { DispatchRuleId, UpdateStoreInput } from "@massage-note/contracts";
import { cents, formatMoneyInput, parsePercent } from "../../lib/money";
import type { StoreDetails } from "../../lib/types";
import { cashSettlementDraft, cashSettlementPayload } from "./cash-settlement-settings";
import { payrollPayoutDraft, payrollPayoutPayload } from "./payroll-payout-settings";
import { dispatchSmsDraft, dispatchSmsPayload } from "./store-message-settings";

export const storeSettingsGroups = {
  profile: "店铺资料",
  dispatch: "排工与通知",
  discounts: "自动优惠",
  payroll: "工资与现金",
  owner: "店主管理",
} as const;

export type StoreSettingsGroup = keyof typeof storeSettingsGroups;

export function storeSettingsDraft(store: StoreDetails) {
  const dispatchRuleId: DispatchRuleId | "" = store.dispatchRuleId ?? "";
  return {
    name: store.name,
    timezone: store.timezone,
    closingDefaultLocale: store.closingDefaultLocale,
    commission: String(store.globalCommissionBps / 100),
    cashSettings: cashSettlementDraft(store),
    payoutSettings: payrollPayoutDraft(store.payrollPayoutSettings),
    automaticDispatchEnabled: store.automaticDispatchEnabled,
    excludeHighlightedFromDispatch: store.excludeHighlightedFromDispatch ?? false,
    dispatchRuleId,
    sms: dispatchSmsDraft(store.dispatchSms),
    autoDiscountEnabled: store.mondayThursdayAutoDiscountEnabled,
    autoDiscountThreshold: formatMoneyInput(store.mondayThursdayAutoDiscountThresholdCents),
    autoDiscountAmount: formatMoneyInput(store.mondayThursdayAutoDiscountAmountCents),
    giftCardDiscountEnabled: store.giftCardAutoDiscountEnabled,
    giftCardDiscountThreshold: formatMoneyInput(store.giftCardAutoDiscountThresholdCents),
    giftCardDiscountPercent: String(store.giftCardAutoDiscountBps / 100),
  };
}

export type StoreSettingsDraft = ReturnType<typeof storeSettingsDraft>;
export const draftChanged = <T>(before: T, after: T) =>
  JSON.stringify(before) !== JSON.stringify(after);

export function storeSettingsPayload(
  group: Exclude<StoreSettingsGroup, "owner">,
  version: number,
  initial: StoreSettingsDraft,
  draft: StoreSettingsDraft,
): UpdateStoreInput {
  switch (group) {
    case "profile":
      return {
        version,
        ...(draft.name !== initial.name && { name: draft.name }),
        ...(draft.timezone !== initial.timezone && { timezone: draft.timezone }),
        ...(draft.closingDefaultLocale !== initial.closingDefaultLocale && {
          closingDefaultLocale: draft.closingDefaultLocale,
        }),
      };
    case "dispatch": {
      const smsChanged = draftChanged(initial.sms, draft.sms);
      return {
        version,
        ...(draft.automaticDispatchEnabled !== initial.automaticDispatchEnabled && {
          automaticDispatchEnabled: draft.automaticDispatchEnabled,
        }),
        ...(draft.dispatchRuleId !== initial.dispatchRuleId && {
          dispatchRuleId: draft.dispatchRuleId || null,
        }),
        ...(draft.excludeHighlightedFromDispatch !== initial.excludeHighlightedFromDispatch && {
          excludeHighlightedFromDispatch: draft.excludeHighlightedFromDispatch,
        }),
        ...(smsChanged && {
          // SMS updates must carry a store field and stay consistent with the active dispatch rule.
          automaticDispatchEnabled: draft.automaticDispatchEnabled,
          dispatchSms: dispatchSmsPayload(
            { ...draft.sms, enabled: draft.automaticDispatchEnabled && draft.sms.enabled },
            initial.sms,
          ),
        }),
      };
    }
    case "discounts": {
      const serviceChanged =
        draft.autoDiscountEnabled !== initial.autoDiscountEnabled ||
        draft.autoDiscountThreshold !== initial.autoDiscountThreshold ||
        draft.autoDiscountAmount !== initial.autoDiscountAmount;
      const giftChanged =
        draft.giftCardDiscountEnabled !== initial.giftCardDiscountEnabled ||
        draft.giftCardDiscountThreshold !== initial.giftCardDiscountThreshold ||
        draft.giftCardDiscountPercent !== initial.giftCardDiscountPercent;
      return {
        version,
        ...(serviceChanged && {
          mondayThursdayAutoDiscountEnabled: draft.autoDiscountEnabled,
          mondayThursdayAutoDiscountThresholdCents: draft.autoDiscountThreshold.trim()
            ? cents(draft.autoDiscountThreshold, "自动折扣应用门槛")
            : 0,
          mondayThursdayAutoDiscountAmountCents: draft.autoDiscountAmount.trim()
            ? cents(draft.autoDiscountAmount, "自动折扣额度")
            : 0,
        }),
        ...(giftChanged && {
          giftCardAutoDiscountEnabled: draft.giftCardDiscountEnabled,
          giftCardAutoDiscountThresholdCents: draft.giftCardDiscountEnabled
            ? cents(draft.giftCardDiscountThreshold, "礼物卡自动折扣门槛")
            : 0,
          giftCardAutoDiscountBps: draft.giftCardDiscountEnabled
            ? parsePercent(draft.giftCardDiscountPercent, "礼物卡自动折扣")
            : 0,
        }),
      };
    }
    case "payroll":
      return {
        version,
        ...(draft.commission !== initial.commission && {
          globalCommissionBps: parsePercent(draft.commission, "全店默认提成"),
        }),
        ...(draftChanged(initial.payoutSettings, draft.payoutSettings) && {
          payrollPayoutRules: payrollPayoutPayload(draft.payoutSettings),
        }),
        ...(draftChanged(initial.cashSettings, draft.cashSettings) &&
          cashSettlementPayload(draft.cashSettings)),
      };
  }
}
