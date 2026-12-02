// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import { StoreAiChat } from "./store-ai-chat";

vi.mock("../lib/api", () => ({ apiRequest: vi.fn(), errorMessage: (error: Error) => error.message }));
vi.mock("./use-ai-voice-input", () => ({ useAiVoiceInput: () => ({ recording: false }) }));

it("resumes the same saved conversation from both workspace entry points", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const path = "/stores/store/ai/conversations";
  const calls = vi.mocked(apiRequest);
  calls.mockImplementation(async (url) => {
    if (url === path) return [{ id: "shared", assistantType: "STORE", lastMessageAt: "2026-12-02T05:00:00.000Z" }];
    if (url === path + "/shared") return {
      turns: [{ id: "message", text: "Show today's records", answer: "Two records", outcome: "SUCCESS" }], nextBefore: null,
    };
    throw new Error("Unexpected request");
  });
  try {
    await act(async () => root.render(<StoreAiChat key="work" storeId="store" timezone="America/New_York" entry="work" floating />));
    expect(host.textContent).toContain("Two records");
    await act(async () => root.render(<StoreAiChat key="finance" storeId="store" timezone="America/New_York" entry="finance" />));
    expect(host.textContent).toContain("Two records");
    expect(calls.mock.calls.map(([url]) => url)).toEqual([path, path + "/shared", path, path + "/shared"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
