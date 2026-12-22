// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  noteServerVersion,
  registerVersionReloadBlocker,
  resetVersionReload,
  versionReloadIdleMs,
} from "./version-reload";

let reload: ReturnType<typeof vi.fn<() => void>>;
let visibility: DocumentVisibilityState;
const setVisibility = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "2.0.15");
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  window.sessionStorage.clear();
  document.body.innerHTML = "";
  reload = vi.fn<() => void>();
  resetVersionReload(reload);
});
afterEach(() => {
  resetVersionReload();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("reloads once when a page that saw a newer server version returns from the background", () => {
  noteServerVersion("2.0.16");
  expect(reload).not.toHaveBeenCalled();
  // Becoming visible without having been hidden is not a return.
  document.dispatchEvent(new Event("visibilitychange"));
  expect(reload).not.toHaveBeenCalled();
  setVisibility("hidden");
  expect(reload).not.toHaveBeenCalled();
  setVisibility("visible");
  expect(reload).toHaveBeenCalledOnce();
  expect(JSON.parse(window.sessionStorage.getItem("massage_note_reloaded_for_version")!)).toEqual([
    "2.0.16",
  ]);

  // The reloaded page meets the same version again (a rollout in progress): no second reload for it.
  resetVersionReload(reload);
  noteServerVersion("2.0.16");
  setVisibility("hidden");
  setVisibility("visible");
  vi.advanceTimersByTime(versionReloadIdleMs * 2);
  expect(reload).toHaveBeenCalledOnce();
});

it("reloads at most once per version while two releases answer side by side", () => {
  const returnToPage = () => {
    setVisibility("hidden");
    setVisibility("visible");
  };
  // This tab runs 2.0.15; the new release 2.0.16 answers and the page reloads into it.
  noteServerVersion("2.0.16");
  returnToPage();
  expect(reload).toHaveBeenCalledTimes(1);

  // The reloaded bundle is 2.0.16, but the old release still answers some requests (or the deploy was rolled back).
  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "2.0.16");
  resetVersionReload(reload);
  noteServerVersion("2.0.15");
  returnToPage();
  expect(reload).toHaveBeenCalledTimes(2);

  // Back on a 2.0.15 bundle that again meets 2.0.16, and the other way round: both were reloaded for once, so no more.
  for (const [build, server] of [
    ["2.0.15", "2.0.16"],
    ["2.0.16", "2.0.15"],
    ["2.0.15", "2.0.16"],
  ] as const) {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", build);
    resetVersionReload(reload);
    noteServerVersion(server);
    returnToPage();
    vi.advanceTimersByTime(versionReloadIdleMs * 2);
  }
  expect(reload).toHaveBeenCalledTimes(2);
});

it("reloads a visible page after two minutes without pointer or keyboard input", () => {
  noteServerVersion("2.0.16");
  vi.advanceTimersByTime(versionReloadIdleMs - 10_000);
  window.dispatchEvent(new Event("pointerdown"));
  vi.advanceTimersByTime(versionReloadIdleMs - 10_000);
  window.dispatchEvent(new KeyboardEvent("keydown"));
  vi.advanceTimersByTime(versionReloadIdleMs - 10_000);
  expect(reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(15_000);
  expect(reload).toHaveBeenCalledOnce();
});

it("does nothing for the same version, a missing or malformed header, or a build without a version", () => {
  noteServerVersion("2.0.15");
  noteServerVersion(null);
  noteServerVersion("<script>");
  setVisibility("hidden");
  setVisibility("visible");
  vi.advanceTimersByTime(versionReloadIdleMs * 2);
  expect(reload).not.toHaveBeenCalled();

  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "");
  noteServerVersion("2.0.16");
  setVisibility("hidden");
  setVisibility("visible");
  vi.advanceTimersByTime(versionReloadIdleMs * 2);
  expect(reload).not.toHaveBeenCalled();
});

it("forgets a newer version when the server answers with this build's version again", () => {
  noteServerVersion("2.0.16");
  noteServerVersion("2.0.15");
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).not.toHaveBeenCalled();
});

it("waits while a blocker, an open dialog or a focused field could hold the user's input", () => {
  let saving = true;
  const unregister = registerVersionReloadBlocker(() => saving);
  noteServerVersion("2.0.16");
  setVisibility("hidden");
  setVisibility("visible");
  vi.advanceTimersByTime(versionReloadIdleMs + 5_000);
  expect(reload).not.toHaveBeenCalled();
  saving = false;
  unregister();

  document.body.innerHTML = `<section role="dialog" aria-modal="true"></section>`;
  vi.advanceTimersByTime(versionReloadIdleMs + 5_000);
  expect(reload).not.toHaveBeenCalled();
  // A closed <dialog> left in the document does not hold it, a focused text field does.
  document.body.innerHTML = `<dialog aria-modal="true"></dialog><input type="text" />`;
  document.querySelector("input")!.focus();
  vi.advanceTimersByTime(versionReloadIdleMs + 5_000);
  expect(reload).not.toHaveBeenCalled();
  document.querySelector("input")!.blur();
  vi.advanceTimersByTime(5_000);
  expect(reload).toHaveBeenCalledOnce();
});

it("never reloads a hidden page or one that cannot remember the reload", () => {
  noteServerVersion("2.0.16");
  setVisibility("hidden");
  vi.advanceTimersByTime(versionReloadIdleMs * 3);
  expect(reload).not.toHaveBeenCalled();
  vi.stubGlobal("sessionStorage", {
    getItem: () => null,
    setItem: () => {
      throw new Error("disabled");
    },
  });
  setVisibility("visible");
  vi.advanceTimersByTime(versionReloadIdleMs * 3);
  expect(reload).not.toHaveBeenCalled();
});

it("holds the reload while the work-record save manager has an unresolved save", async () => {
  vi.useRealTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // A rejected save leaves no write in flight, only the failed task the save manager keeps for a retry.
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ code: "VALIDATION_FAILED", message: "bad" }), {
          status: 422,
        }),
      ),
    ),
  );
  const { WorkRecordSaveProvider, useWorkRecordSaveManager } =
    await import("../app/work-record-save-provider");
  const { LanguageProvider } = await import("../app/language-provider");
  let manager!: NonNullable<ReturnType<typeof useWorkRecordSaveManager>>;
  function Probe() {
    manager = useWorkRecordSaveManager()!;
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root: Root = createRoot(container);
  await act(async () =>
    root.render(
      <LanguageProvider initialLocale="zh-CN">
        <WorkRecordSaveProvider>
          <Probe />
        </WorkRecordSaveProvider>
      </LanguageProvider>,
    ),
  );
  await act(async () =>
    manager.submit({
      id: "task",
      storeId: "s",
      businessDate: "2026-12-17",
      storeName: "Shop",
      employeeName: "Alex",
      request: { path: "/stores/s/work-records", method: "POST", body: {} },
      draft: { kind: "quick", employeeId: "e", serviceId: "v", mode: "NORMAL", startTime: "10:00" },
    }),
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(manager.getSnapshot().tasks[0]!.status).toBe("failed");
  noteServerVersion("2.0.16");
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  container.remove();
  await act(async () => {
    await Promise.resolve();
  });
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).toHaveBeenCalledOnce();
});

it("holds the reload over unsubmitted edits in an inline form once focus has moved to a toggle or away", () => {
  document.body.innerHTML = `<form><input name="name" value="Old" /><input type="checkbox" id="toggle" /><button type="submit">Save</button></form><button id="elsewhere" type="button">x</button>`;
  document.querySelector("form")!.addEventListener("submit", (event) => event.preventDefault());
  noteServerVersion("2.0.16");
  const name = document.querySelector<HTMLInputElement>("input[name=name]")!;
  name.focus();
  name.value = "New store name";
  name.dispatchEvent(new Event("input", { bubbles: true }));
  const toggle = document.querySelector<HTMLInputElement>("#toggle")!;
  toggle.focus();
  toggle.click();
  // Idle path, focus on the checkbox.
  vi.advanceTimersByTime(versionReloadIdleMs * 2);
  expect(reload).not.toHaveBeenCalled();
  // Visibility path, focus on nothing editable.
  toggle.blur();
  setVisibility("hidden");
  setVisibility("visible");
  vi.advanceTimersByTime(versionReloadIdleMs * 2);
  expect(reload).not.toHaveBeenCalled();
  // Saving the form settles its edits.
  document.querySelector<HTMLButtonElement>("button[type=submit]")!.click();
  document.querySelector<HTMLButtonElement>("#elsewhere")!.focus();
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).toHaveBeenCalledOnce();
});

it("holds the reload over an edited field outside a form until that editor leaves the page", () => {
  document.body.innerHTML = `<section><textarea></textarea></section>`;
  noteServerVersion("2.0.16");
  const text = document.querySelector("textarea")!;
  text.focus();
  text.value = "typed but not sent";
  text.dispatchEvent(new Event("input", { bubbles: true }));
  text.blur();
  setVisibility("hidden");
  setVisibility("visible");
  vi.advanceTimersByTime(versionReloadIdleMs * 2);
  expect(reload).not.toHaveBeenCalled();
  document.querySelector("section")!.remove();
  vi.advanceTimersByTime(5_000);
  expect(reload).toHaveBeenCalledOnce();
});

it("treats a focused checkbox, radio or file input as a field in use", () => {
  noteServerVersion("2.0.16");
  for (const type of ["checkbox", "radio", "file"]) {
    document.body.innerHTML = `<input type="${type}" />`;
    document.querySelector("input")!.focus();
    setVisibility("hidden");
    setVisibility("visible");
    vi.advanceTimersByTime(versionReloadIdleMs * 2);
    expect(reload).not.toHaveBeenCalled();
  }
  document.querySelector("input")!.blur();
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).toHaveBeenCalledOnce();
});

it("holds the reload while a write sent through apiRequest has not settled, and not for reads", async () => {
  vi.useRealTimers();
  let answer!: (response: Response) => void;
  const fetch = vi.fn((_url: string, init?: RequestInit) =>
    (init?.method ?? "GET") === "GET"
      ? new Promise<Response>(() => undefined)
      : new Promise<Response>((resolve) => {
          answer = resolve;
        }),
  );
  vi.stubGlobal("fetch", fetch);
  const { apiRequest } = await import("./api");
  noteServerVersion("2.0.16");
  void apiRequest("/stores/s/boards/2026-12-17");
  const write = apiRequest("/stores/s/closing", { method: "POST", body: {} });
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).not.toHaveBeenCalled();
  answer(new Response("{}", { status: 200 }));
  await write;
  // The read still pending does not hold it.
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).toHaveBeenCalledOnce();
});

it("lets a failed write settle the hold too", async () => {
  vi.useRealTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("offline"))),
  );
  const { apiRequest } = await import("./api");
  noteServerVersion("2.0.16");
  await expect(apiRequest("/stores/s", { method: "PATCH", body: {} })).rejects.toThrow("offline");
  setVisibility("hidden");
  setVisibility("visible");
  expect(reload).toHaveBeenCalledOnce();
});
