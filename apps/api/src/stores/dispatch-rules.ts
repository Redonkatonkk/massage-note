import {
  dispatchRuleIdSchema,
  fullTimePartTimeDispatchRule,
  type DispatchRuleId,
} from "@massage-note/contracts";

type DispatchStore = {
  id: string;
  automaticDispatchEnabled: boolean;
  dispatchRuleId: string | null;
};

export function selectedDispatchRule(
  store: DispatchStore,
  legacyStoreId = process.env.DISPATCH_ROTATION_STORE_ID,
): DispatchRuleId | null {
  const saved = dispatchRuleIdSchema.safeParse(store.dispatchRuleId).data;
  if (saved) return saved;
  // Pre-upgrade enabled stores have no saved rule. Only the configured store may inherit one.
  return store.dispatchRuleId === null &&
    store.automaticDispatchEnabled &&
    store.id === legacyStoreId?.trim().toLowerCase()
    ? fullTimePartTimeDispatchRule
    : null;
}

export function activeDispatchRule(store: DispatchStore): DispatchRuleId | null {
  return store.automaticDispatchEnabled ? selectedDispatchRule(store) : null;
}

export function usesFullTimeRotation(store: DispatchStore): boolean {
  return activeDispatchRule(store) === fullTimePartTimeDispatchRule;
}
