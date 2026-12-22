// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import { StoreAiChat } from "./store-ai-chat";

vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api")>()),
  apiRequest: vi.fn(),
}));

const track = { stop: vi.fn(), addEventListener: vi.fn() };
const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
const getUserMedia = vi.fn<() => Promise<typeof stream>>();
const uploads: {
  url: URL;
  init: RequestInit;
  resolve: (response: Response) => void;
  reject: (error: Error) => void;
}[] = [];
const addModule = vi.fn();

class Worklet {
  port = {
    onmessage: null as ((message: { data: Float32Array | "flushed" }) => void) | null,
    postMessage: vi.fn(() => this.port.onmessage?.({ data: "flushed" })),
    close: vi.fn(),
  };
  connect = vi.fn();
  disconnect = vi.fn();

  constructor() {
    worklet = this;
  }
}

let host: HTMLDivElement;
let root: Root;
let worklet: Worklet;

function frame(value: number) {
  return new Float32Array(960).fill(value);
}

function feed(count: number, amplitude: number) {
  for (let index = 0; index < count; index++) worklet.port.onmessage?.({ data: frame(amplitude) });
}

function speak() {
  feed(42, 0.04);
  feed(18, 0.001);
}

function mount(storeId = "store") {
  return act(async () =>
    root.render(<StoreAiChat storeId={storeId} timezone="America/New_York" />),
  );
}

function voiceButton() {
  return host.querySelector<HTMLButtonElement>(".voice-button")!;
}
function sendButton() {
  return host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
}
function draft() {
  return host.querySelector<HTMLTextAreaElement>("textarea")!;
}

function typeDraft(value: string) {
  const field = draft();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = 48_000;
      state = "running";
      audioWorklet = { addModule };
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createMediaStreamSource = () => ({ connect: (node: Worklet) => node });
    },
  );
  vi.stubGlobal("AudioWorkletNode", Worklet);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  getUserMedia.mockResolvedValue(stream);
  vi.mocked(apiRequest).mockResolvedValue([]);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          uploads.push({ url: new URL(url, "http://localhost"), init, resolve, reject });
        }),
    ),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  uploads.length = 0;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("appends pause-delimited transcripts in order while still recording, preserves the draft and flushes the tail", async () => {
  await mount();
  await act(async () => typeDraft("Details: "));
  await act(async () => voiceButton().click());
  expect(addModule).toHaveBeenCalledWith("/voice-capture.js");
  await act(async () => {
    speak();
    speak();
  });
  expect(uploads).toHaveLength(2);
  expect(uploads[0]?.url.pathname).toBe("/api/v1/stores/store/ai/work/transcribe-segment");
  expect(uploads[0]?.init.body).toMatchObject({ type: "audio/wav" });
  expect(voiceButton().textContent).toBe("停止录音");
  expect(track.stop).not.toHaveBeenCalled();
  expect(sendButton().disabled).toBe(true);

  await act(async () => uploads[1]?.resolve(Response.json({ text: "Card forty." })));
  expect(draft().value).toBe("Details: ");
  draft().focus();
  draft().setSelectionRange(1, 2);
  await act(async () => uploads[0]?.resolve(Response.json({ text: "Cash sixty." })));
  expect(draft().value).toBe("Details: Cash sixty. Card forty.");
  expect(draft().selectionStart).toBe(1);
  expect(draft().selectionEnd).toBe(2);

  await act(async () => {
    feed(25, 0.04);
    voiceButton().click();
  });
  expect(uploads).toHaveLength(3);
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(sendButton().disabled).toBe(true);
  await act(async () => uploads[2]?.resolve(Response.json({ text: "Tip twenty." })));
  expect(draft().value).toBe("Details: Cash sixty. Card forty. Tip twenty.");
  expect(sendButton().disabled).toBe(false);
});

it("retries a network interruption once and keeps later text when a segment fails", async () => {
  await mount();
  await act(async () => {
    voiceButton().click();
  });
  await act(async () => {
    speak();
    speak();
  });
  await act(async () => uploads[0]?.reject(new TypeError("Network interrupted")));
  expect(uploads).toHaveLength(3);
  expect(uploads[2]?.init.body).toBe(uploads[0]?.init.body);
  await act(async () => uploads[1]?.resolve(Response.json({ text: "刷卡四十。" })));
  expect(draft().value).toBe("");
  await act(async () => uploads[2]?.resolve(Response.json({}, { status: 503 })));
  expect(draft().value).toBe("刷卡四十。");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("补录");
  expect(voiceButton().disabled).toBe(false);
  await act(async () => voiceButton().click());
  expect(sendButton().disabled).toBe(false);
});

it("waits for a Chinese input method to commit before appending recognized text", async () => {
  await mount();
  await act(async () => voiceButton().click());
  await act(async () => speak());
  await act(async () => {
    draft().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    typeDraft("备");
    uploads[0]?.resolve(Response.json({ text: "现金六十。" }));
  });
  expect(draft().value).toBe("备");
  await act(async () => {
    draft().dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true, data: "备注：" }),
    );
    typeDraft("备注：");
  });
  expect(draft().value).toBe("备注：现金六十。");
});

it("joins speech across a forced cut without inserting a sentence break into an amount", async () => {
  await mount();
  await act(async () => voiceButton().click());
  await act(async () => feed(225, 0.04));
  await act(async () => uploads[0]?.resolve(Response.json({ text: "刷卡。" })));
  expect(draft().value).toBe("刷卡");
  await act(async () => {
    feed(20, 0.04);
    voiceButton().click();
  });
  await act(async () => uploads[1]?.resolve(Response.json({ text: "四十美元。" })));
  expect(draft().value).toBe("刷卡四十美元。");
});

it("discards outstanding uploads on a store change even when a canceled response arrives late", async () => {
  await mount();
  await act(async () => voiceButton().click());
  await act(async () => speak());
  expect(uploads).toHaveLength(1);
  await mount("other");
  await act(async () => uploads[0]?.resolve(Response.json({ text: "旧店铺的转写" })));
  expect(uploads[0]?.init.signal?.aborted).toBe(true);
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(draft().value).toBe("");
  expect(voiceButton().textContent).toBe("语音输入");
});

it("releases a late microphone grant after the user cancels startup", async () => {
  let grant!: (value: typeof stream) => void;
  getUserMedia.mockReturnValueOnce(
    new Promise((resolve) => {
      grant = resolve;
    }),
  );
  await mount();
  await act(async () => voiceButton().click());
  expect(voiceButton().textContent).toBe("取消录音");
  await act(async () => voiceButton().click());
  await act(async () => grant(stream));
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(addModule).not.toHaveBeenCalled();
  expect(uploads).toHaveLength(0);
});
