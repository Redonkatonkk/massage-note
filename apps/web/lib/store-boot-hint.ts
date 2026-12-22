import type { StoreRole } from "./types";

/**
 * A per-tab hint of the store and role `/me` selected on the previous page, so the next full page load (AppNav links
 * are plain documents) can start its store reads in parallel with `/me`. It holds no names, phone numbers or other
 * personal data, and it never authorizes anything: the server checks every request, and a page may use speculative
 * results only after `/me` confirms the same store and role (`bootHintMatches`). sessionStorage keeps it to one tab
 * and clears it with the tab.
 */
export interface StoreBootHint {
  storeId: string;
  role: StoreRole;
}

const key = "massage_note_store_boot_hint";
const roles: readonly StoreRole[] = ["OWNER", "MANAGER", "EMPLOYEE"];
// Store ids are UUIDs or other URL-safe ids; anything else is treated as no hint.
const storeIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

// Session storage can be disabled or full; a missing hint only means the page waits for `/me` as before.
const session = {
  getItem(name: string): string | null {
    try {
      return window.sessionStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem(name: string, value: string): boolean {
    try {
      window.sessionStorage.setItem(name, value);
      return true;
    } catch {
      return false;
    }
  },
  removeItem(name: string): boolean {
    try {
      window.sessionStorage.removeItem(name);
      return true;
    } catch {
      return false;
    }
  },
};

/** Remember the membership `/me` selected. Only its store id and role are stored; `null` clears the hint. */
export function saveStoreBootHint(
  membership: { store: { id: string }; role: StoreRole } | null | undefined,
): boolean {
  if (!membership) return session.removeItem(key);
  const hint: StoreBootHint = { storeId: membership.store.id, role: membership.role };
  if (!isStoreBootHint(hint)) return session.removeItem(key);
  return session.setItem(key, JSON.stringify(hint));
}

/**
 * The hint for this page load, or `null` when there is none, it is malformed, or the URL asks for another store
 * (`requestedStoreId`, e.g. `?store=`), whose role is unknown.
 */
export function readStoreBootHint(requestedStoreId?: string | null): StoreBootHint | null {
  const raw = session.getItem(key);
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isStoreBootHint(parsed)) return null;
  if (requestedStoreId && requestedStoreId !== parsed.storeId) return null;
  return { storeId: parsed.storeId, role: parsed.role };
}

export function clearStoreBootHint(): boolean {
  return session.removeItem(key);
}

/** Whether speculative reads started from `hint` may be used for the membership `/me` selected. */
export function bootHintMatches(
  hint: StoreBootHint | null | undefined,
  membership: { store: { id: string }; role: StoreRole } | null | undefined,
): boolean {
  return (
    !!hint && !!membership && hint.storeId === membership.store.id && hint.role === membership.role
  );
}

function isStoreBootHint(value: unknown): value is StoreBootHint {
  if (!value || typeof value !== "object") return false;
  const { storeId, role } = value as Record<string, unknown>;
  return (
    typeof storeId === "string" && storeIdPattern.test(storeId) && roles.includes(role as StoreRole)
  );
}
