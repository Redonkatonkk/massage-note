// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import { saveStoreBootHint } from "../../lib/store-boot-hint";
import { AssistantPageClient } from "./assistant-page-client";

vi.mock("../../lib/api", () => ({
  apiRequest: vi.fn(),
  errorMessage: (error: Error) => error.message,
}));
const chat = vi.hoisted(() => ({
  start: vi.fn(),
  props: [] as Array<{ storeId: string; start?: unknown }>,
}));
vi.mock("../store-ai-chat", () => ({
  StoreAiChat: (props: { storeId: string; start?: unknown }) => {
    chat.props.push(props);
    return null;
  },
  startStoreAiChat: chat.start,
}));
vi.mock("../../lib/realtime", () => ({ useStoreRealtime: () => "" }));

it("keeps the startup error visible and retries the store request in place", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const request = vi.mocked(apiRequest);
  request.mockRejectedValueOnce(new Error("Store request failed")).mockResolvedValueOnce({
    memberships: [{ store: { id: "store", name: "Test store", timezone: "America/New_York" } }],
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AssistantPageClient />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(host.querySelector("h1")?.textContent).toBe("暂时无法打开 AI 助手");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Store request failed");
    expect(host.querySelector(".spinner")).toBeNull();
    const retry = host.querySelector<HTMLButtonElement>(".error-card button")!;
    expect(retry.textContent?.trim()).toBe("重试");
    await act(async () => retry.click());
    expect(host.querySelector("h1")?.textContent).toBe("AI 助手");
    expect(request.mock.calls.map(([path]) => path)).toEqual(["/me", "/me"]);
    expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

async function renderAssistant() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AssistantPageClient />));
  return async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  };
}
const profile = (role: string) => ({
  memberships: [{ role, store: { id: "store", name: "Test store", timezone: "America/New_York" } }],
});

it("starts the remembered store's conversation reads beside /me and hands them over once /me confirms the membership", async () => {
  const request = vi.mocked(apiRequest);
  request.mockReset().mockResolvedValue(profile("MANAGER"));
  chat.start.mockReset();
  chat.props.length = 0;
  const started = Promise.resolve({ chats: [], latest: null });
  chat.start.mockReturnValue(started);
  saveStoreBootHint({ store: { id: "store" }, role: "MANAGER" });
  const cleanup = await renderAssistant();
  try {
    expect(chat.start).toHaveBeenCalledWith("store", expect.any(AbortSignal));
    expect(request.mock.calls.map(([path]) => path)).toEqual(["/me"]);
    expect(chat.props.at(-1)).toMatchObject({ storeId: "store", start: started });
  } finally {
    await cleanup();
    window.sessionStorage.clear();
  }
});

it("drops the started reads when /me selects another role, so the chat reads for itself", async () => {
  const request = vi.mocked(apiRequest);
  request.mockReset().mockResolvedValue(profile("EMPLOYEE"));
  chat.start
    .mockReset()
    .mockReturnValue(Promise.reject(Object.assign(new Error("forbidden"), { status: 403 })));
  chat.props.length = 0;
  saveStoreBootHint({ store: { id: "store" }, role: "MANAGER" });
  const cleanup = await renderAssistant();
  try {
    expect(chat.start).toHaveBeenCalledOnce();
    expect(chat.props.at(-1)).toMatchObject({ storeId: "store", start: undefined });
    expect(JSON.parse(window.sessionStorage.getItem("massage_note_store_boot_hint")!)).toEqual({
      storeId: "store",
      role: "EMPLOYEE",
    });
  } finally {
    await cleanup();
    window.sessionStorage.clear();
  }
});
