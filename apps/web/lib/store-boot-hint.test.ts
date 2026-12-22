import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  bootHintMatches,
  clearStoreBootHint,
  readStoreBootHint,
  saveStoreBootHint,
} from "./store-boot-hint";

let values: Map<string, string>;
beforeEach(() => {
  values = new Map();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const membership = {
  id: "membership-1",
  role: "MANAGER" as const,
  displayName: "Private Name",
  phoneNumber: "+15551234567",
  store: { id: "4f1c2b4e-1111-4222-8333-944455556666", name: "Store Name" },
};

it("stores only the selected store id and role", () => {
  expect(saveStoreBootHint(membership)).toBe(true);
  const stored = [...values.values()].join("");
  expect(JSON.parse(stored)).toEqual({ storeId: membership.store.id, role: "MANAGER" });
  for (const secret of ["Private Name", "+15551234567", "Store Name", "membership-1"])
    expect(stored).not.toContain(secret);
  expect(readStoreBootHint()).toEqual({ storeId: membership.store.id, role: "MANAGER" });
  expect(readStoreBootHint(membership.store.id)).toEqual({
    storeId: membership.store.id,
    role: "MANAGER",
  });
});

it("gives no hint for another requested store, malformed data or after clearing", () => {
  saveStoreBootHint(membership);
  expect(readStoreBootHint("another-store")).toBeNull();
  values.set("massage_note_store_boot_hint", "{not json");
  expect(readStoreBootHint()).toBeNull();
  values.set(
    "massage_note_store_boot_hint",
    JSON.stringify({ storeId: membership.store.id, role: "ADMIN" }),
  );
  expect(readStoreBootHint()).toBeNull();
  values.set(
    "massage_note_store_boot_hint",
    JSON.stringify({ storeId: "../stores", role: "OWNER" }),
  );
  expect(readStoreBootHint()).toBeNull();
  saveStoreBootHint(membership);
  expect(clearStoreBootHint()).toBe(true);
  expect(readStoreBootHint()).toBeNull();
  saveStoreBootHint(membership);
  saveStoreBootHint(null);
  expect(readStoreBootHint()).toBeNull();
});

it("lets speculative reads be used only when /me selects the same store and role", () => {
  const hint = { storeId: membership.store.id, role: "MANAGER" as const };
  expect(bootHintMatches(hint, membership)).toBe(true);
  expect(bootHintMatches(hint, { ...membership, role: "EMPLOYEE" })).toBe(false);
  expect(bootHintMatches(hint, { ...membership, store: { id: "other" } })).toBe(false);
  expect(bootHintMatches(null, membership)).toBe(false);
  expect(bootHintMatches(hint, null)).toBe(false);
});

it("works without session storage", () => {
  vi.stubGlobal("window", {
    get sessionStorage() {
      throw new Error("SecurityError");
    },
  });
  expect(saveStoreBootHint(membership)).toBe(false);
  expect(readStoreBootHint()).toBeNull();
  expect(clearStoreBootHint()).toBe(false);
});
