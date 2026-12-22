import { isPortfolioDemo } from "./demo-mode";

/**
 * A tab keeps running the bundle it loaded until it reloads, so after a deployment an open page can run old code for
 * hours. The Worker names its version on every `/api` response; when that differs from this build's version
 * (`NEXT_PUBLIC_APP_VERSION`, injected by next.config from apps/web/package.json), the page reloads once per server
 * version, and only at a safe moment: nothing unsaved could be lost and the user is not in the middle of anything.
 * The NAS, the portfolio demo and builds without a version send or know none, and nothing happens.
 */
export const serverVersionHeader = "X-Massage-Note-Version";
export const versionReloadIdleMs = 120_000;
const checkIntervalMs = 5_000;
const reloadedKey = "massage_note_reloaded_for_version";
const versionPattern = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?$/;

const blockers = new Set<() => boolean>();
let pending: string | undefined;
let installed: (() => void) | undefined;
let lastInput = 0;
let hiddenSinceCheck = false;
let reloadPage = () => window.location.reload();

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
};

/**
 * Registers a check that holds the reload while it returns true (for example unresolved work-record saves, which live
 * only in memory). Returns the unregister function.
 */
export function registerVersionReloadBlocker(blocker: () => boolean): () => void {
  blockers.add(blocker);
  return () => {
    blockers.delete(blocker);
  };
}

// Buttons and hidden inputs hold no input; every other control does, toggles and file pickers included.
const nonEditableInputTypes = new Set(["button", "submit", "reset", "image", "hidden"]);
function isEditable(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
    return true;
  return target instanceof HTMLInputElement && !nonEditableInputTypes.has(target.type);
}
function editingField(): boolean {
  return isEditable(document.activeElement);
}

/**
 * Edits the user has not submitted yet. An edited control inside a form marks that form until the form is submitted or
 * reset; one outside a form marks itself. A mark lasts while its element is in the document, so it fails closed: a page
 * with leftover edits reloads only after a submit or once that editor is gone (closed or navigated away).
 */
const edited = new Set<Element>();
let editTracking: (() => void) | undefined;
function trackEdits() {
  if (editTracking || typeof document === "undefined") return;
  const edit = (event: Event) => {
    const target = event.target;
    if (isEditable(target)) edited.add(target.closest("form") ?? target);
  };
  const settle = (event: Event) => {
    if (event.target instanceof Element) edited.delete(event.target);
  };
  document.addEventListener("input", edit, true);
  document.addEventListener("change", edit, true);
  document.addEventListener("submit", settle, true);
  document.addEventListener("reset", settle, true);
  editTracking = () => {
    document.removeEventListener("input", edit, true);
    document.removeEventListener("change", edit, true);
    document.removeEventListener("submit", settle, true);
    document.removeEventListener("reset", settle, true);
  };
}
function unsavedEdits(): boolean {
  for (const element of edited) {
    if (element.isConnected) return true;
    edited.delete(element);
  }
  return false;
}
// Edits made before the first newer version is seen count too, so tracking starts with the page.
trackEdits();

/** Writes (`apiRequest` calls other than GET/HEAD) that have not settled: a reload would hide whether they happened. */
const pendingWrites = new Set<object>();
/** Called by `apiRequest` when a write starts; the returned function must run once it settles, either way. */
export function trackPendingWrite(): () => void {
  const write = {};
  pendingWrites.add(write);
  return () => {
    pendingWrites.delete(write);
  };
}

function blocked(): boolean {
  if (document.visibilityState !== "visible") return true;
  if (pendingWrites.size > 0) return true;
  for (const blocker of blockers) {
    try {
      if (blocker()) return true;
    } catch {
      return true;
    }
  }
  // Any open dialog, sheet, editor or assistant panel, any focused form field and any unsubmitted edit may hold input.
  // A closed <dialog> stays in the document, so only an open one counts.
  if (
    document.querySelector(
      "dialog[open], :not(dialog)[role='dialog'], :not(dialog)[role='alertdialog'], :not(dialog)[aria-modal='true']",
    )
  )
    return true;
  return editingField() || unsavedEdits();
}

/**
 * The server versions this tab has already reloaded for. Every one is kept (not only the last), so while two releases
 * answer side by side (a rollout or a rollback in progress) the tab reloads at most once for each of them instead of
 * alternating between them on every idle spell.
 */
const maxRememberedVersions = 20;
function reloadedVersions(): string[] {
  const stored = session.getItem(reloadedKey);
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (Array.isArray(parsed))
      return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    /* An unreadable value counts as the one version it holds. */
  }
  return [stored];
}

function attempt() {
  const version = pending;
  if (!version || blocked()) return;
  // Without a stored guard a reload could repeat on every response, so a tab that cannot store one never reloads.
  const remembered = [...reloadedVersions().filter((item) => item !== version), version].slice(
    -maxRememberedVersions,
  );
  if (!session.setItem(reloadedKey, JSON.stringify(remembered))) {
    pending = undefined;
    return;
  }
  pending = undefined;
  reloadPage();
}

function install() {
  if (installed) return;
  lastInput = Date.now();
  hiddenSinceCheck = document.visibilityState === "hidden";
  const input = () => {
    lastInput = Date.now();
  };
  const visibility = () => {
    if (document.visibilityState === "hidden") {
      hiddenSinceCheck = true;
      return;
    }
    if (!hiddenSinceCheck) return;
    hiddenSinceCheck = false;
    attempt();
    // Held: the idle clock starts when the page is seen again.
    lastInput = Date.now();
  };
  const idle = () => {
    if (document.visibilityState === "visible" && Date.now() - lastInput >= versionReloadIdleMs)
      attempt();
  };
  const inputEvents = ["pointerdown", "keydown", "wheel", "touchstart", "input"] as const;
  inputEvents.forEach((type) =>
    window.addEventListener(type, input, { capture: true, passive: true }),
  );
  document.addEventListener("visibilitychange", visibility);
  const timer = window.setInterval(idle, checkIntervalMs);
  installed = () => {
    inputEvents.forEach((type) => window.removeEventListener(type, input, { capture: true }));
    document.removeEventListener("visibilitychange", visibility);
    window.clearInterval(timer);
  };
}

/** Called by `apiRequest` with the `X-Massage-Note-Version` value of every response (null when absent). */
export function noteServerVersion(value: string | null) {
  const build = process.env.NEXT_PUBLIC_APP_VERSION;
  if (
    isPortfolioDemo ||
    !build ||
    !value ||
    typeof window === "undefined" ||
    typeof document === "undefined"
  )
    return;
  const version = value.trim();
  if (!versionPattern.test(version)) return;
  if (version === build) {
    pending = undefined;
    return;
  }
  // Once per server version and tab: a reload that still meets that version (a rollout in progress) waits for the next one.
  if (reloadedVersions().includes(version)) return;
  pending = version;
  install();
}

/** Test hook: forget the pending version, edits and writes, detach the listeners and blockers, and optionally replace the reload. */
export function resetVersionReload(reload: () => void = () => window.location.reload()) {
  installed?.();
  installed = undefined;
  pending = undefined;
  blockers.clear();
  edited.clear();
  pendingWrites.clear();
  editTracking?.();
  editTracking = undefined;
  trackEdits();
  reloadPage = reload;
}
