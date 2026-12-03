import { fullTimePartTimeDispatchRule, type DispatchRuleId } from "@massage-note/contracts";

type DispatchStore = { id: string; automaticDispatchEnabled: boolean; dispatchRuleId: string | null };

export function availableDispatchRules(storeId: string): DispatchRuleId[] {
  return storeId === process.env.DISPATCH_ROTATION_STORE_ID?.trim().toLowerCase()
    ? [fullTimePartTimeDispatchRule]
    : [];
}

export function selectedDispatchRule(store: DispatchStore): DispatchRuleId | null {
  const [legacyRule] = availableDispatchRules(store.id);
  if (!legacyRule) return null;
  if (store.dispatchRuleId === legacyRule) return legacyRule;
  // Pre-upgrade enabled stores have no saved rule. Only the configured store may inherit one.
  return store.dispatchRuleId === null && store.automaticDispatchEnabled ? legacyRule : null;
}

export function activeDispatchRule(store: DispatchStore): DispatchRuleId | null {
  return store.automaticDispatchEnabled ? selectedDispatchRule(store) : null;
}

export function usesFullTimeRotation(store: DispatchStore): boolean {
  return activeDispatchRule(store) === fullTimePartTimeDispatchRule;
}
