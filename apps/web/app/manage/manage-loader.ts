import { apiRequest } from "../../lib/api";
import { browserStorage } from "../../lib/browser-storage";
import { appHref } from "../../lib/demo-mode";
import type { RealtimeChange } from "../../lib/realtime";
import { manageRefreshScope } from "../../lib/realtime-scope";
import { createRefreshQueue } from "../../lib/refresh-queue";
import {
  bootHintMatches,
  readStoreBootHint,
  saveStoreBootHint,
  type StoreBootHint,
} from "../../lib/store-boot-hint";
import type {
  CatalogResponse,
  JoinRequest,
  MeResponse,
  MembershipSummary,
  StoreDetails,
  StoreMember,
  WorkBotSettings,
} from "../../lib/types";
import { showWorkBot } from "../../lib/work-bot-visibility";

/** The page-level reads of the manage page. The recovery lists belong to `RecoveryPanel`. */
export type ManagePageSection = "store" | "catalog" | "members" | "joinRequests" | "workBot";
export type ManageReadSection = "me" | ManagePageSection;
export const managePageSections: readonly ManagePageSection[] = [
  "store",
  "catalog",
  "members",
  "joinRequests",
  "workBot",
];

export interface ManageLoaderSetters {
  setMe(value: MeResponse): void;
  setMembership(value: MembershipSummary): void;
  setStore(value: StoreDetails): void;
  setCatalog(value: CatalogResponse): void;
  setMembers(value: StoreMember[]): void;
  setRequests(value: JoinRequest[]): void;
  setWorkBot(value: WorkBotSettings | null): void;
}

type Viewer = StoreBootHint;
type RefreshQueue = ReturnType<typeof createRefreshQueue>;
type Read = { section: ManagePageSection; ticket: number } & (
  { ok: true; value: unknown } | { ok: false; reason: unknown }
);

const sameViewer = (left: Viewer | null, right: Viewer | null) =>
  !!left && !!right && left.storeId === right.storeId && left.role === right.role;
const viewerOf = (membership: MembershipSummary): Viewer => ({
  storeId: membership.store.id,
  role: membership.role,
});
const accessDenied = (caught: unknown) =>
  [401, 403].includes((caught as { status?: number } | null)?.status ?? 0);

/** The membership the page shows: `?store=`, then the remembered store, then the first membership. */
export function selectManageMembership(profile: MeResponse): MembershipSummary | undefined {
  const requestedStore = new URL(window.location.href).searchParams.get("store");
  return (
    profile.memberships.find((item) => item.store.id === requestedStore) ??
    profile.memberships.find(
      (item) => item.store.id === browserStorage.getItem("massage_note_store_id"),
    ) ??
    profile.memberships[0]
  );
}

/**
 * The store and role the previous page selected, when this page load will most likely select the same store. A hint
 * only lets the store reads start beside `/me`; their results are used after `/me` confirms the same store and role.
 */
export function currentStoreBootHint(): StoreBootHint | null {
  const requested = new URL(window.location.href).searchParams.get("store");
  const hint = readStoreBootHint(requested);
  const remembered = browserStorage.getItem("massage_note_store_id");
  if (!hint || (!requested && remembered && remembered !== hint.storeId)) return null;
  return hint;
}

/** One read of a section. `undefined` means the viewer's role does not read it (nothing is requested). */
function readSection(section: ManagePageSection, viewer: Viewer): Promise<unknown> {
  const base = `/stores/${viewer.storeId}`;
  const manager = viewer.role !== "EMPLOYEE";
  switch (section) {
    case "store":
      return apiRequest<StoreDetails>(base);
    case "catalog":
      return apiRequest<CatalogResponse>(`${base}/catalog${manager ? "?includeDeleted=true" : ""}`);
    case "members":
      return manager ? apiRequest<StoreMember[]>(`${base}/members`) : Promise.resolve(undefined);
    case "joinRequests":
      return manager
        ? apiRequest<JoinRequest[]>(`${base}/join-requests`)
        : Promise.resolve(undefined);
    case "workBot":
      return manager
        ? showWorkBot
          ? apiRequest<WorkBotSettings>(`${base}/work-bot`)
          : Promise.resolve(null)
        : Promise.resolve(undefined);
  }
}

/**
 * Loads the manage page with as few sequential round trips as possible.
 *
 * - `loadAll` reads `/me` and every page section in one wave when the store and role are already known (the current
 *   membership, or on first load the per-tab boot hint). The results are used only when `/me` selects the same store
 *   and role; otherwise they are discarded (with any 401/403 they produced) and read again for the selected membership.
 * - `refresh(sections)` re-reads only what a save or a realtime change touched.
 * - Every read takes a ticket per section, so a response never replaces one from a read that started later for the
 *   same store and role; data for a previous viewer is always replaced by the first read for the current one.
 * - All reads go through one refresh queue per section, so a save and its realtime echo coalesce.
 */
export function createManageLoader(setters: ManageLoaderSetters) {
  let viewer: Viewer | null = null;
  const issued: Record<ManageReadSection, number> = {
    me: 0,
    store: 0,
    catalog: 0,
    members: 0,
    joinRequests: 0,
    workBot: 0,
  };
  const applied: Record<ManageReadSection, number> = { ...issued };
  // The viewer each page section was last applied for. Tickets are compared only between reads for the same viewer:
  // the first read for a new store or role always replaces data a read for the previous one applied, even a later read.
  const appliedFor: Partial<Record<ManagePageSection, Viewer>> = {};
  const claim = (section: ManageReadSection) => ++issued[section];
  const fresh = (section: ManageReadSection, ticket: number) => {
    if (ticket < applied[section]) return false;
    applied[section] = ticket;
    return true;
  };
  const freshFor = (section: ManagePageSection, ticket: number, target: Viewer) => {
    if (sameViewer(appliedFor[section] ?? null, target) && ticket < applied[section]) return false;
    applied[section] = ticket;
    appliedFor[section] = target;
    return true;
  };

  function startReads(target: Viewer, sections: readonly ManagePageSection[]): Promise<Read[]> {
    return Promise.all(
      sections.map((section) => {
        const ticket = claim(section);
        return readSection(section, target).then(
          (value): Read => ({ section, ticket, ok: true, value }),
          (reason: unknown): Read => ({ section, ticket, ok: false, reason }),
        );
      }),
    );
  }

  function apply(target: Viewer, reads: Read[]) {
    // Results for a store or role the page no longer shows are dropped.
    if (!sameViewer(viewer, target)) return;
    for (const read of reads) {
      if (!read.ok || read.value === undefined || !freshFor(read.section, read.ticket, target))
        continue;
      switch (read.section) {
        case "store":
          setters.setStore(read.value as StoreDetails);
          break;
        case "catalog":
          setters.setCatalog(read.value as CatalogResponse);
          break;
        case "members":
          setters.setMembers(read.value as StoreMember[]);
          break;
        case "joinRequests":
          setters.setRequests(read.value as JoinRequest[]);
          break;
        case "workBot":
          setters.setWorkBot(read.value as WorkBotSettings | null);
          break;
      }
    }
  }

  function showMembership(profile: MeResponse, selected: MembershipSummary, ticket: number) {
    saveStoreBootHint(selected);
    if (!fresh("me", ticket)) return;
    viewer = viewerOf(selected);
    setters.setMe(profile);
    setters.setMembership(selected);
  }

  async function loadAll(): Promise<void> {
    const guess = viewer ?? currentStoreBootHint();
    const meTicket = claim("me");
    const profileRequest = apiRequest<MeResponse>("/me");
    const speculative = guess ? startReads(guess, managePageSections) : null;
    const profile = await profileRequest;
    const selected = selectManageMembership(profile);
    if (!selected) {
      saveStoreBootHint(null);
      window.location.replace(appHref("/"));
      return;
    }
    const target = viewerOf(selected);
    let reads = speculative && bootHintMatches(guess, selected) ? await speculative : null;
    // A 401/403 on a guessed read is not shown: the reads run again for the membership `/me` confirmed.
    if (reads?.some((read) => !read.ok && accessDenied(read.reason))) reads = null;
    reads ??= await startReads(target, managePageSections);
    showMembership(profile, selected, meTicket);
    // What did load is shown; the first failure is still reported (a 401 sends the page to the login).
    apply(target, reads);
    const failure = reads.find((read) => !read.ok);
    if (failure && !failure.ok) throw failure.reason;
  }

  async function loadMe(): Promise<void> {
    const current = viewer;
    if (!current) return queues.all.request();
    const ticket = claim("me");
    const profile = await apiRequest<MeResponse>("/me");
    const selected = selectManageMembership(profile);
    // A changed role or store changes which reads the page may make: load everything again.
    if (!selected || !sameViewer(viewer, viewerOf(selected))) return queues.all.request();
    showMembership(profile, selected, ticket);
  }

  async function loadSection(section: ManagePageSection): Promise<void> {
    const current = viewer;
    if (!current) return queues.all.request();
    const reads = await startReads(current, [section]);
    apply(current, reads);
    const failure = reads.find((read) => !read.ok);
    if (failure && !failure.ok) throw failure.reason;
  }

  const queues: Record<ManageReadSection | "all", RefreshQueue> = {
    all: createRefreshQueue(loadAll),
    me: createRefreshQueue(loadMe),
    store: createRefreshQueue(() => loadSection("store")),
    catalog: createRefreshQueue(() => loadSection("catalog")),
    members: createRefreshQueue(() => loadSection("members")),
    joinRequests: createRefreshQueue(() => loadSection("joinRequests")),
    workBot: createRefreshQueue(() => loadSection("workBot")),
  };

  async function refresh(sections: Iterable<ManageReadSection>): Promise<void> {
    const list = [...new Set(sections)];
    const before = viewer;
    const results = await Promise.allSettled(list.map((section) => queues[section].request()));
    // When the store or role changed meanwhile (a `/me` read handed off to the full load), the section reads made for
    // the previous viewer are moot: the full load read every section again, and its own outcome is what counts. Those
    // reads are often refused (a demoted manager's member list), which must not mark the refresh failed.
    const viewerChanged = !sameViewer(before, viewer);
    const failure = results.find(
      (result, index) => result.status === "rejected" && (list[index] === "me" || !viewerChanged),
    );
    if (failure?.status === "rejected") throw failure.reason;
  }

  return {
    loadAll: () => queues.all.request(),
    refresh,
    /** The realtime listener: targeted reads for known entities, the full load for `store`, unknown and full changes. */
    refreshChange(change: RealtimeChange): Promise<void> {
      const scope = manageRefreshScope(change);
      if (scope === "all") return queues.all.request();
      return refresh(
        [...scope].filter(
          (section): section is ManageReadSection =>
            section === "me" || (managePageSections as readonly string[]).includes(section),
        ),
      );
    },
  };
}

export type ManageLoader = ReturnType<typeof createManageLoader>;
