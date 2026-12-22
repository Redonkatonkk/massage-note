// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import { readStoreBootHint, saveStoreBootHint } from "../../lib/store-boot-hint";
import type { MeResponse } from "../../lib/types";
import { createManageLoader } from "./manage-loader";

vi.mock("../../lib/api", () => ({ apiRequest: vi.fn() }));
const request = vi.mocked(apiRequest);

type Deferred = { resolve: (value: unknown) => void; reject: (reason: unknown) => void };
let pending: Map<string, Deferred[]>;
const paths = () => request.mock.calls.map(([path]) => path);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
function settle(path: string, value: unknown, fail = false) {
  const deferred = pending.get(path)?.shift();
  if (!deferred) throw new Error(`No open request for ${path}`);
  if (fail) deferred.reject(value);
  else deferred.resolve(value);
}
const me = (role: "OWNER" | "MANAGER" | "EMPLOYEE", storeId = "store"): MeResponse =>
  ({
    memberships: [
      {
        id: "membership",
        role,
        displayName: "Owner",
        isServiceProvider: false,
        store: { id: storeId, name: "Store", timezone: "UTC" },
      },
    ],
  }) as unknown as MeResponse;
const forbidden = Object.assign(new Error("forbidden"), { status: 403 });

function setup() {
  const setters = {
    setMe: vi.fn(),
    setMembership: vi.fn(),
    setStore: vi.fn(),
    setCatalog: vi.fn(),
    setMembers: vi.fn(),
    setRequests: vi.fn(),
    setWorkBot: vi.fn(),
  };
  return { setters, loader: createManageLoader(setters) };
}

beforeEach(() => {
  pending = new Map();
  request.mockReset().mockImplementation(
    (path) =>
      new Promise((resolve, reject) => {
        pending.set(path, [...(pending.get(path) ?? []), { resolve, reject }]);
      }) as never,
  );
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/manage");
});
afterEach(() => vi.restoreAllMocks());

const managerReads = [
  "/stores/store",
  "/stores/store/catalog?includeDeleted=true",
  "/stores/store/members",
  "/stores/store/join-requests",
];

async function answerManagerReads(store: unknown = { id: "store" }) {
  settle("/stores/store", store);
  settle("/stores/store/catalog?includeDeleted=true", { serviceItems: [] });
  settle("/stores/store/members", []);
  settle("/stores/store/join-requests", []);
  await flush();
}

it("reads every manager section in one wave after /me, without the deleted lists", async () => {
  const { loader, setters } = setup();
  const done = loader.loadAll();
  await flush();
  expect(paths()).toEqual(["/me"]);
  settle("/me", me("MANAGER"));
  await flush();
  expect(paths()).toEqual(["/me", ...managerReads]);
  await answerManagerReads();
  await done;
  expect(setters.setMembership).toHaveBeenCalledWith(expect.objectContaining({ role: "MANAGER" }));
  expect(setters.setStore).toHaveBeenCalledWith({ id: "store" });
  expect(readStoreBootHint()).toEqual({ storeId: "store", role: "MANAGER" });
});

it("starts the hinted store reads beside /me and uses them once /me confirms the store and role", async () => {
  saveStoreBootHint({ store: { id: "store" }, role: "MANAGER" });
  const { loader, setters } = setup();
  const done = loader.loadAll();
  await flush();
  expect(paths()).toEqual(["/me", ...managerReads]);
  await answerManagerReads();
  // Nothing is shown before /me confirms the role.
  expect(setters.setStore).not.toHaveBeenCalled();
  expect(setters.setMembership).not.toHaveBeenCalled();
  settle("/me", me("MANAGER"));
  await done;
  expect(paths()).toHaveLength(5);
  expect(setters.setStore).toHaveBeenCalledOnce();
  expect(setters.setMembers).toHaveBeenCalledWith([]);
});

it("discards hinted reads and their 403s when /me selects another role, then reads as that role", async () => {
  saveStoreBootHint({ store: { id: "store" }, role: "MANAGER" });
  const { loader, setters } = setup();
  const done = loader.loadAll();
  await flush();
  settle("/stores/store/members", forbidden, true);
  settle("/stores/store/join-requests", forbidden, true);
  settle("/stores/store", { id: "stale" });
  settle("/stores/store/catalog?includeDeleted=true", { manager: true });
  settle("/me", me("EMPLOYEE"));
  await flush();
  expect(paths().slice(5)).toEqual(["/stores/store", "/stores/store/catalog"]);
  settle("/stores/store", { id: "store" });
  settle("/stores/store/catalog", { employee: true });
  await done;
  expect(setters.setStore.mock.calls).toEqual([[{ id: "store" }]]);
  expect(setters.setCatalog.mock.calls).toEqual([[{ employee: true }]]);
  expect(setters.setMembers).not.toHaveBeenCalled();
  expect(readStoreBootHint()).toEqual({ storeId: "store", role: "EMPLOYEE" });
});

it("reads again when a confirmed hinted read was refused", async () => {
  saveStoreBootHint({ store: { id: "store" }, role: "MANAGER" });
  const { loader, setters } = setup();
  const done = loader.loadAll();
  await flush();
  settle("/stores/store", forbidden, true);
  settle("/stores/store/catalog?includeDeleted=true", {});
  settle("/stores/store/members", []);
  settle("/stores/store/join-requests", []);
  settle("/me", me("MANAGER"));
  await flush();
  expect(paths().slice(5)).toEqual(managerReads);
  await answerManagerReads({ id: "fresh" });
  await done;
  expect(setters.setStore.mock.calls).toEqual([[{ id: "fresh" }]]);
});

it("ignores a hint for another remembered store and reports a /me 401", async () => {
  saveStoreBootHint({ store: { id: "other" }, role: "OWNER" });
  window.localStorage.setItem("massage_note_store_id", "store");
  const { loader } = setup();
  const done = loader.loadAll();
  await flush();
  expect(paths()).toEqual(["/me"]);
  settle("/me", Object.assign(new Error("signed out"), { status: 401 }), true);
  await expect(done).rejects.toMatchObject({ status: 401 });
});

async function booted(role: "MANAGER" | "EMPLOYEE" = "MANAGER") {
  const value = setup();
  const done = value.loader.loadAll();
  await flush();
  settle("/me", me(role));
  await flush();
  if (role === "MANAGER") await answerManagerReads();
  else {
    settle("/stores/store", { id: "store" });
    settle("/stores/store/catalog", {});
  }
  await done;
  request.mockClear();
  Object.values(value.setters).forEach((setter) => setter.mockClear());
  return value;
}

it("re-reads only the sections a save or a realtime change touched", async () => {
  const { loader, setters } = await booted();
  const catalog = loader.refresh(["catalog"]);
  await flush();
  expect(paths()).toEqual(["/stores/store/catalog?includeDeleted=true"]);
  settle("/stores/store/catalog?includeDeleted=true", { next: true });
  await catalog;
  expect(setters.setCatalog).toHaveBeenCalledWith({ next: true });

  request.mockClear();
  await loader.refreshChange({
    full: false,
    changes: [{ entityType: "shift", businessDate: "2026-12-17" }],
  });
  await loader.refreshChange({
    full: false,
    changes: [{ entityType: "work_record", businessDate: "2026-12-17" }],
  });
  expect(paths()).toEqual([]);

  const join = loader.refreshChange({
    full: false,
    changes: [{ entityType: "store_join_request", businessDate: null }],
  });
  await flush();
  expect(paths()).toEqual([
    "/stores/store",
    "/stores/store/members",
    "/stores/store/join-requests",
  ]);
  settle("/stores/store", { id: "store" });
  settle("/stores/store/members", [{ id: "new" }]);
  settle("/stores/store/join-requests", []);
  await join;
  expect(setters.setMembers).toHaveBeenCalledWith([{ id: "new" }]);
});

it("loads everything again for store changes and when a membership change altered the viewer's role", async () => {
  const { loader, setters } = await booted();
  const full = loader.refreshChange({
    full: false,
    changes: [{ entityType: "store", businessDate: null }],
  });
  await flush();
  expect(paths()).toEqual(["/me", ...managerReads]);
  settle("/me", me("MANAGER"));
  await answerManagerReads();
  await full;

  request.mockClear();
  const membership = loader.refreshChange({
    full: false,
    changes: [{ entityType: "store_membership", businessDate: null }],
  });
  await flush();
  expect(paths()).toEqual([
    "/me",
    "/stores/store",
    "/stores/store/members",
    "/stores/store/join-requests",
  ]);
  // The demoted viewer's manager-only reads, sent beside /me, are refused.
  settle("/stores/store", { id: "store" });
  settle("/stores/store/members", forbidden, true);
  settle("/stores/store/join-requests", forbidden, true);
  await flush();
  settle("/me", me("EMPLOYEE"));
  await flush();
  // The demoted viewer reloads with its new role (guessing the old one alongside /me, then reading as an employee).
  expect(paths().slice(4)).toEqual(["/me", ...managerReads]);
  settle("/me", me("EMPLOYEE"));
  settle("/stores/store", { id: "store" });
  settle("/stores/store/catalog?includeDeleted=true", { manager: true });
  settle("/stores/store/members", forbidden, true);
  settle("/stores/store/join-requests", forbidden, true);
  await flush();
  expect(paths().slice(9)).toEqual(["/stores/store", "/stores/store/catalog"]);
  settle("/stores/store", { id: "store", demoted: true });
  settle("/stores/store/catalog", { employee: true });
  // The full load for the new role succeeded, so the change is handled: the refused reads for the old role are moot.
  await expect(membership).resolves.toBeUndefined();
  expect(setters.setMembership).toHaveBeenLastCalledWith(
    expect.objectContaining({ role: "EMPLOYEE" }),
  );
  expect(setters.setCatalog).toHaveBeenLastCalledWith({ employee: true });
});

it("never lets an older response replace one from a read that started later", async () => {
  const { loader, setters } = await booted();
  const full = loader.loadAll();
  await flush();
  const store = loader.refresh(["store"]);
  await flush();
  // The full load's store read (older) and the targeted one (newer); the targeted one is applied first.
  settle("/stores/store", { id: "store", version: 1 });
  settle("/stores/store", { id: "store", version: 2 });
  await store;
  settle("/me", me("MANAGER"));
  settle("/stores/store/catalog?includeDeleted=true", {});
  settle("/stores/store/members", []);
  settle("/stores/store/join-requests", []);
  await full;
  expect(setters.setStore.mock.calls).toEqual([[{ id: "store", version: 2 }]]);
});

it("still reports a refused section read when the viewer did not change", async () => {
  const { loader } = await booted();
  const membership = loader.refreshChange({
    full: false,
    changes: [{ entityType: "store_membership", businessDate: null }],
  });
  await flush();
  settle("/stores/store", { id: "store" });
  settle("/stores/store/members", forbidden, true);
  settle("/stores/store/join-requests", []);
  settle("/me", me("MANAGER"));
  await expect(membership).rejects.toBe(forbidden);
});

it("lets the first read for a new role replace data a later read for the previous role applied", async () => {
  const { loader, setters } = await booted();
  const role = loader.refresh(["me"]);
  await flush();
  settle("/me", me("EMPLOYEE"));
  await flush();
  // The full load guesses the old role beside /me, then reads as an employee once /me confirms the new role.
  settle("/me", me("EMPLOYEE"));
  await answerManagerReads();
  expect(paths().slice(-2)).toEqual(["/stores/store", "/stores/store/catalog"]);
  // Before the page switches to the employee view, a realtime catalog read for the manager view starts and lands.
  const catalog = loader.refresh(["catalog"]);
  await flush();
  settle("/stores/store/catalog?includeDeleted=true", { manager: true });
  await catalog;
  expect(setters.setCatalog).toHaveBeenLastCalledWith({ manager: true });
  settle("/stores/store", { id: "store" });
  settle("/stores/store/catalog", { employee: true });
  await role;
  expect(setters.setMembership).toHaveBeenLastCalledWith(
    expect.objectContaining({ role: "EMPLOYEE" }),
  );
  expect(setters.setCatalog).toHaveBeenLastCalledWith({ employee: true });
});
