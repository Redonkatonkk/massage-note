// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";
import { noteServerVersion, resetVersionReload } from "../lib/version-reload";
import { StoreAiChat } from "./store-ai-chat";

vi.mock("../lib/api", () => ({
  apiRequest: vi.fn(),
  errorMessage: (error: Error) => error.message,
}));
const voice = vi.hoisted(() => ({ status: "idle" }));
vi.mock("./use-ai-voice-input", () => ({ useAiVoiceInput: () => ({ status: voice.status }) }));

it("renders a saved Markdown reply in both floating and full-page chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const path = "/stores/store/ai/conversations";
  const calls = vi.mocked(apiRequest);
  const question = "**统计** 11 月日均客流、平均服务时长和平均单价";
  const answer = [
    "**2026 年 11 月（11 月 1 日至 30 日）**，门店共接待 **421 人次**。",
    "",
    "| 指标 | 结果 |",
    "|---|---:|",
    "| 日均客流 | **14.03 人次 / 天** |",
    "| 平均单价 | **$90.62 / 人次** |",
    "| 平均服务时长 | **暂无法核准**，服务明细返回不完整 |",
    "",
    "平均单价按折后实收计算。",
    "数据仅包括服务费。",
    "",
    "- 查看[计算口径](/help)",
    "- ![图表说明](https://example.com/report.png)",
    "- <b>原始 HTML</b>",
  ].join("\n");
  calls.mockImplementation(async (url) => {
    if (url === path)
      return [{ id: "shared", assistantType: "STORE", lastMessageAt: "2026-12-02T05:00:00.000Z" }];
    if (url === path + "/shared")
      return {
        turns: [{ id: "message", text: question, answer, outcome: "SUCCESS" }],
        nextBefore: null,
      };
    throw new Error("Unexpected request");
  });
  try {
    for (const entry of ["work", "finance"] as const) {
      await act(async () =>
        root.render(
          <StoreAiChat
            key={entry}
            storeId="store"
            timezone="America/New_York"
            entry={entry}
            floating={entry === "work"}
          />,
        ),
      );
      const reply = host.querySelector(".store-ai-reply");
      const tableRegion = reply?.querySelector<HTMLElement>(
        '[role="region"][aria-label="回复表格"]',
      );
      const table = tableRegion?.querySelector("table");
      expect(host.querySelector(".chat-message.user p")?.textContent).toBe(question);
      expect(reply?.querySelector("p strong")?.textContent).toBe(
        "2026 年 11 月（11 月 1 日至 30 日）",
      );
      expect(tableRegion?.tabIndex).toBe(0);
      expect(Array.from(table?.querySelectorAll("th") ?? [], (cell) => cell.textContent)).toEqual([
        "指标",
        "结果",
      ]);
      expect(table?.querySelectorAll("tbody tr")).toHaveLength(3);
      expect(table?.tBodies[0]?.rows[1]?.cells[1]?.style.textAlign).toBe("right");
      expect(table?.querySelectorAll("td strong")[1]?.textContent).toBe("$90.62 / 人次");
      expect(table?.textContent).toContain("暂无法核准，服务明细返回不完整");
      expect(reply?.querySelector("p br")?.parentElement?.textContent).toContain(
        "数据仅包括服务费。",
      );
      expect(reply?.querySelector("li a")?.getAttribute("href")).toBe("/help");
      expect(reply?.textContent).toContain("图表说明");
      expect(reply?.querySelector("img, b")).toBeNull();
    }
    expect(calls.mock.calls.map(([url]) => url)).toEqual([
      path,
      path + "/shared",
      path,
      path + "/shared",
    ]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("sends with Enter, keeps Shift+Enter for a newline and ignores Enter that commits an input method", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const path = "/stores/store/ai/conversations";
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  calls.mockImplementation(async (url, options) => {
    if (url === path)
      return [{ id: "shared", assistantType: "STORE", lastMessageAt: "2026-12-02T05:00:00.000Z" }];
    if (url === path + "/shared") return { turns: [], nextBefore: null };
    if (url === path + "/shared/messages" && options?.method === "POST")
      return { id: "reply", text: "第一行\n第二行", answer: "好的", outcome: "SUCCESS" };
    throw new Error("Unexpected request");
  });
  const field = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
  const press = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
      ...init,
    });
    field().dispatchEvent(event);
    return event;
  };
  const posts = () => calls.mock.calls.filter(([, options]) => options?.method === "POST");
  try {
    await act(async () => root.render(<StoreAiChat storeId="store" timezone="America/New_York" />));
    expect(field().getAttribute("enterkeyhint")).toBe("send");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        field(),
        "第一行\n第二行",
      );
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    let event!: KeyboardEvent;
    await act(async () => {
      event = press({ shiftKey: true });
    });
    expect(event.defaultPrevented).toBe(false);
    await act(async () => {
      event = press({ isComposing: true });
    });
    expect(event.defaultPrevented).toBe(false);
    expect(posts()).toHaveLength(0);
    await act(async () => {
      event = press({});
    });
    expect(event.defaultPrevented).toBe(true);
    expect(posts()).toEqual([
      [
        path + "/shared/messages",
        { method: "POST", body: expect.objectContaining({ text: "第一行\n第二行" }) },
      ],
    ]);
    expect(field().value).toBe("");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

async function mountChat(element: React.ReactElement) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  return {
    host,
    async rerender(next: React.ReactElement) {
      await act(async () => root.render(next));
    },
    async cleanup() {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    },
  };
}
const chatPath = "/stores/store/ai/conversations";
const saved = (id: string) => ({
  id,
  assistantType: "STORE",
  lastMessageAt: "2026-12-02T05:00:00.000Z",
});
async function type(host: HTMLElement, text: string) {
  const field = host.querySelector<HTMLTextAreaElement>("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = (host: HTMLElement) =>
  act(async () => {
    host.querySelector<HTMLFormElement>("form.chat-composer")!.requestSubmit();
  });

it("sends a picked photo with the typed instruction and renders its work previews", async () => {
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:work-photo");
  const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  window.localStorage.clear();
  const text = "填入对应日期的记工";
  const sendPath = `${chatPath}/shared/messages`;
  calls.mockImplementation(async (url) => {
    if (url === chatPath) return [saved("shared")];
    if (url === `${chatPath}/shared`) return { turns: [], nextBefore: null };
    if (url === sendPath)
      return {
        id: "photo-turn",
        text,
        hasImage: true,
        outcome: "PREVIEW",
        answer: "请核对记工预览。",
        photoPreviews: ["2026-07-31", "2026-08-01"].map((date) => ({
          previewId: date,
          operation: "work_create_detailed",
          status: "PENDING",
          expiresAt: "2030-12-30T12:00:00Z",
          payload: {
            params: {},
            targetName: "Amy",
            data: {
              create: {
                startAt: `${date}T11:00:00-04:00`,
                employeeMembershipId: "amy-id",
                durationMinutes: null,
              },
              details: { businessDate: date },
            },
          },
        })),
      };
    throw new Error("Unexpected request");
  });
  const chat = await mountChat(<StoreAiChat storeId="store" timezone="America/New_York" />);
  try {
    const picker = chat.host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(picker, "files", {
      value: [new File(["image"], "work.jpg", { type: "image/jpeg" })],
    });
    await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
    expect(chat.host.querySelector(".composer-attachment")?.textContent).toContain("work.jpg");
    await type(chat.host, text);
    await submit(chat.host);
    await act(async () => {
      await vi.waitFor(() =>
        expect(calls).toHaveBeenCalledWith(sendPath, {
          method: "POST",
          body: expect.objectContaining({
            text,
            image: { mediaType: "image/jpeg", base64: "aW1hZ2U=" },
          }),
        }),
      );
    });
    const cards = chat.host.querySelectorAll(".ai-preview");
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toContain("2026-07-31");
    expect(cards[1]?.textContent).toContain("2026-08-01");
    expect(cards[0]?.textContent).toContain("待付款");
    expect(chat.host.querySelector(".composer-attachment")).toBeNull();
  } finally {
    await chat.cleanup();
    createUrl.mockRestore();
    revokeUrl.mockRestore();
  }
});

it("reads the remembered conversation's history beside the list and reads again only when it is not the newest", async () => {
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  window.localStorage.clear();
  window.localStorage.setItem("massage_note_ai_conversation:store", "older");
  let answerList!: (value: unknown) => void;
  calls.mockImplementation(async (url) => {
    if (url === chatPath)
      return new Promise((resolve) => {
        answerList = resolve;
      });
    if (url === `${chatPath}/older`)
      return { turns: [{ id: "old", text: "旧问题", outcome: "SUCCESS" }], nextBefore: null };
    if (url === `${chatPath}/newer`)
      return { turns: [{ id: "new", text: "新问题", outcome: "SUCCESS" }], nextBefore: null };
    throw new Error("Unexpected request");
  });
  const chat = await mountChat(<StoreAiChat storeId="store" timezone="America/New_York" />);
  try {
    expect(calls.mock.calls.map(([url]) => url)).toEqual([chatPath, `${chatPath}/older`]);
    await act(async () => answerList([saved("newer"), saved("older")]));
    expect(calls.mock.calls.map(([url]) => url)).toEqual([
      chatPath,
      `${chatPath}/older`,
      `${chatPath}/newer`,
    ]);
    expect(chat.host.querySelector(".chat-message.user p")?.textContent).toBe("新问题");
    expect(window.localStorage.getItem("massage_note_ai_conversation:store")).toBe("newer");
  } finally {
    await chat.cleanup();
  }
});

it("uses a first read the page already started and falls back to its own read when that failed", async () => {
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  window.localStorage.clear();
  calls.mockImplementation(async (url) => {
    if (url === chatPath) return [saved("own")];
    if (url === `${chatPath}/own`)
      return { turns: [{ id: "own", text: "自己读取", outcome: "SUCCESS" }], nextBefore: null };
    throw new Error("Unexpected request");
  });
  const started = Promise.resolve({
    chats: [saved("given")],
    latest: {
      id: "given",
      history: { turns: [{ id: "given", text: "页面预读", outcome: "SUCCESS" }], nextBefore: null },
    },
  });
  const chat = await mountChat(
    <StoreAiChat
      key="given"
      storeId="store"
      timezone="America/New_York"
      start={started as never}
    />,
  );
  try {
    expect(calls).not.toHaveBeenCalled();
    expect(chat.host.querySelector(".chat-message.user p")?.textContent).toBe("页面预读");
    expect(window.localStorage.getItem("massage_note_ai_conversation:store")).toBe("given");
    window.localStorage.clear();
    await chat.rerender(
      <StoreAiChat
        key="failed"
        storeId="store"
        timezone="America/New_York"
        start={Promise.reject(Object.assign(new Error("denied"), { status: 403 }))}
      />,
    );
    expect(calls.mock.calls.map(([url]) => url)).toEqual([chatPath, `${chatPath}/own`]);
    expect(chat.host.querySelector(".chat-message.user p")?.textContent).toBe("自己读取");
    expect(chat.host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await chat.cleanup();
  }
});

it("keeps the conversation list when the newest history read fails, without reading the list again", async () => {
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  window.localStorage.clear();
  calls.mockImplementation(async (url) => {
    if (url === chatPath) return [saved("newer"), saved("older")];
    if (url === `${chatPath}/newer`) throw new Error("暂时无法读取");
    throw new Error("Unexpected request");
  });
  const chat = await mountChat(
    <StoreAiChat key="own" storeId="store" timezone="America/New_York" />,
  );
  try {
    expect(calls.mock.calls.map(([url]) => url)).toEqual([chatPath, `${chatPath}/newer`]);
    expect(chat.host.querySelector('[role="alert"]')?.textContent).toBe("暂时无法读取");
    const picker = chat.host.querySelector<HTMLSelectElement>("select[aria-label='聊天记录']")!;
    expect(picker.disabled).toBe(false);
    expect([...picker.options].map((option) => option.value)).toEqual(
      expect.arrayContaining(["newer", "older"]),
    );

    // A page-started read whose history failed is shown the same way; only a failed list read is repeated.
    calls.mockClear();
    const started = Promise.resolve({
      chats: [saved("given")],
      latest: { id: "given", error: new Error("历史读取失败") },
    });
    await chat.rerender(
      <StoreAiChat
        key="given"
        storeId="store"
        timezone="America/New_York"
        start={started as never}
      />,
    );
    expect(calls).not.toHaveBeenCalled();
    expect(chat.host.querySelector('[role="alert"]')?.textContent).toBe("历史读取失败");
    expect(
      chat.host.querySelector<HTMLSelectElement>("select[aria-label='聊天记录']")!.disabled,
    ).toBe(false);
  } finally {
    await chat.cleanup();
  }
});

it("sends the first message without waiting for the list refresh and does not hold the chat for the page reload", async () => {
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  window.localStorage.clear();
  let listReads = 0;
  calls.mockImplementation(async (url, options) => {
    if (url === chatPath && !options?.method)
      return listReads++ ? new Promise(() => undefined) : [];
    if (url === chatPath && options?.method === "POST") return { id: "fresh" };
    if (url === `${chatPath}/fresh/messages`)
      return {
        id: "turn",
        text: "删除记工",
        answer: "已删除",
        outcome: "SUCCESS",
        result: { operation: "work_remove" },
      };
    throw new Error("Unexpected request");
  });
  let failReload!: (reason: unknown) => void;
  const onChanged = vi.fn(
    () =>
      new Promise<void>((_resolve, reject) => {
        failReload = reject;
      }),
  );
  const chat = await mountChat(
    <StoreAiChat storeId="store" timezone="America/New_York" onChanged={onChanged} />,
  );
  try {
    await type(chat.host, "删除记工");
    await submit(chat.host);
    expect(calls.mock.calls.map(([url, options]) => `${options?.method ?? "GET"} ${url}`)).toEqual([
      `GET ${chatPath}`,
      `POST ${chatPath}`,
      `GET ${chatPath}`,
      `POST ${chatPath}/fresh/messages`,
    ]);
    expect(onChanged).toHaveBeenCalledOnce();
    // The reply is shown and the chat is usable while the page reload is still running.
    expect(chat.host.querySelector(".store-ai-reply")?.textContent).toContain("已删除");
    expect(
      [...chat.host.querySelectorAll<HTMLButtonElement>("button")].find(
        (button) => button.textContent === "新建聊天",
      )?.disabled,
    ).toBe(false);
    await act(async () => failReload(new Error("页面刷新失败")));
    expect(chat.host.querySelector('[role="alert"]')?.textContent).toBe("页面刷新失败");
  } finally {
    await chat.cleanup();
  }
});

it("always reads the history again after a confirm, even when the page reload fails", async () => {
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  window.localStorage.clear();
  const preview = {
    previewId: "preview",
    operation: "work_remove",
    status: "PENDING",
    expiresAt: "2099-01-01T00:00:00.000Z",
    payload: { params: {}, data: {} },
  };
  let historyReads = 0;
  calls.mockImplementation(async (url, options) => {
    if (url === chatPath) return [saved("shared")];
    if (url === `${chatPath}/shared`)
      return historyReads++
        ? {
            turns: [
              {
                id: "turn",
                text: "删除",
                answer: "已执行",
                outcome: "SUCCESS",
                preview: { ...preview, status: "CONSUMED" },
              },
            ],
            nextBefore: null,
          }
        : {
            turns: [{ id: "turn", text: "删除", answer: "请确认", outcome: "SUCCESS", preview }],
            nextBefore: null,
          };
    if (url === `${chatPath}/shared/previews/preview/confirm` && options?.method === "POST")
      return {};
    throw new Error("Unexpected request");
  });
  const onChanged = vi.fn(async () => {
    throw new Error("页面刷新失败");
  });
  const chat = await mountChat(
    <StoreAiChat storeId="store" timezone="America/New_York" onChanged={onChanged} />,
  );
  try {
    const confirm = [...chat.host.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent === "确认执行",
    )!;
    await act(async () => confirm.click());
    expect(onChanged).toHaveBeenCalledOnce();
    expect(historyReads).toBe(2);
    expect(chat.host.querySelector(".ai-preview em")?.textContent).toBe("已执行");
    expect(chat.host.querySelector('[role="alert"]')?.textContent).toBe("页面刷新失败");
  } finally {
    await chat.cleanup();
  }
});

it("holds a reload for a new deployment over a draft filled without typing and over a recording", async () => {
  const calls = vi.mocked(apiRequest);
  calls.mockReset();
  window.localStorage.clear();
  calls.mockImplementation(async (url) => {
    if (url === chatPath) return [];
    throw new Error("Unexpected request");
  });
  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "2.0.15");
  const reload = vi.fn<() => void>();
  let visibility: DocumentVisibilityState = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  const returnToPage = () =>
    (["hidden", "visible"] as const).forEach((state) => {
      visibility = state;
      document.dispatchEvent(new Event("visibilitychange"));
    });
  try {
    // An example prompt fills the composer with no input event (as a voice transcript does); focus then moves away.
    resetVersionReload(reload);
    const floating = await mountChat(
      <StoreAiChat storeId="store" timezone="America/New_York" entry="work" floating />,
    );
    try {
      const example = floating.host.querySelector<HTMLButtonElement>(
        ".floating-ai-examples button",
      )!;
      await act(async () => example.click());
      expect(floating.host.querySelector("textarea")!.value).toBe(example.textContent);
      (document.activeElement as HTMLElement | null)?.blur();
      noteServerVersion("2.0.16");
      returnToPage();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      await floating.cleanup();
    }
    // Once the chat (and its draft) is gone, the next return reloads.
    returnToPage();
    expect(reload).toHaveBeenCalledOnce();

    // A recording in progress holds it with an empty composer, until it ends.
    reload.mockClear();
    resetVersionReload(reload);
    window.sessionStorage.clear();
    voice.status = "recording";
    const page = await mountChat(<StoreAiChat storeId="store" timezone="America/New_York" />);
    try {
      noteServerVersion("2.0.16");
      returnToPage();
      expect(reload).not.toHaveBeenCalled();
      voice.status = "idle";
      await page.rerender(<StoreAiChat storeId="store" timezone="America/New_York" />);
      returnToPage();
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      await page.cleanup();
    }
  } finally {
    voice.status = "idle";
    resetVersionReload();
    vi.unstubAllEnvs();
    Reflect.deleteProperty(document, "visibilityState");
    window.sessionStorage.clear();
  }
});
