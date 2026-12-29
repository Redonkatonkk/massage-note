"use client";

import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  storeAiImageMaxBytes,
  storeAiImageTypes,
  type StoreAiImage,
} from "@massage-note/contracts";
import Markdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { apiRequest, errorMessage } from "../lib/api";
import { appHref, isPortfolioDemo } from "../lib/demo-mode";
import { browserStorage } from "../lib/browser-storage";
import { formatUsdPrecise } from "../lib/money";
import type { AiPreview } from "../lib/types";
import { AiPreviewCard } from "./ai-preview-card";
import { useLanguage } from "./language-provider";
import { DataOperationsPanel } from "./manage/data-operations-panel";
import { scrollConversationToEnd } from "./ui/interaction-motion";
import { useAiVoiceInput } from "./use-ai-voice-input";
import { registerVersionReloadBlocker } from "../lib/version-reload";

const composerMaxLength = 4_000;

function encodeImage(file: File): Promise<StoreAiImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () =>
      resolve({
        mediaType: file.type as StoreAiImage["mediaType"],
        base64: String(reader.result).split(",", 2)[1]!,
      });
    reader.readAsDataURL(file);
  });
}

function appendVoiceText(draft: string, transcript: string) {
  const space =
    /[\p{Script=Latin}\p{Number}.,!?;:]$/u.test(draft) &&
    /^[\p{Script=Latin}\p{Number}]/u.test(transcript)
      ? " "
      : "";
  return `${draft}${space}${transcript}`.slice(0, composerMaxLength);
}

type StorePreview = {
  previewId: string;
  operation: string;
  status: string;
  expiresAt: string;
  payload: {
    params: Record<string, string>;
    data: Record<string, unknown>;
    confirmName?: string;
    targetName?: string;
    priceOptions?: string[];
  };
};
type Preview = StorePreview | (AiPreview & { status: string });
type Turn = {
  id: string;
  clientMessageId?: string | null;
  text: string;
  answer?: string;
  outcome: string;
  preview?: Preview | null;
  photoPreviews?: StorePreview[];
  hasImage?: boolean;
  workflow?: "store_import";
  error?: string;
  result?: { operation?: string };
};
type Chat = { id: string; assistantType: string; lastMessageAt: string };
type History = { turns: Turn[]; nextBefore: string | null };
/**
 * The conversation list and the newest conversation's history, which the chat shows first. A failed history read
 * keeps the list (the picker can still open another conversation) and carries its error instead.
 */
export type StoreAiChatStart = {
  chats: Chat[];
  latest: { id: string; history: History } | { id: string; error: unknown } | null;
};

// Only the id of the conversation this browser last showed per store is kept (no message content).
const rememberedChatKey = (storeId: string) => `massage_note_ai_conversation:${storeId}`;

/**
 * Reads the conversation list and, in parallel, the history of the conversation this browser showed last. The list's
 * newest conversation is shown; its history is read again only when it is not the remembered one.
 */
export async function startStoreAiChat(
  storeId: string,
  signal: AbortSignal | null = null,
): Promise<StoreAiChatStart> {
  const path = `/stores/${storeId}/ai/conversations`;
  const remembered = browserStorage.getItem(rememberedChatKey(storeId));
  const list = apiRequest<Chat[]>(path, { signal });
  const rememberedHistory = remembered
    ? apiRequest<History>(`${path}/${remembered}`, { signal }).catch(() => null)
    : null;
  const chats = await list;
  const latest = chats[0];
  if (!latest) return { chats, latest: null };
  try {
    const history =
      (latest.id === remembered ? await rememberedHistory : null) ??
      (await apiRequest<History>(`${path}/${latest.id}`, { signal }));
    return { chats, latest: { id: latest.id, history } };
  } catch (error) {
    return { chats, latest: { id: latest.id, error } };
  }
}

const replyComponents: Components = {
  table: function ReplyTable({ children }) {
    const { locale } = useLanguage();
    return (
      <div
        className="store-ai-reply__table"
        role="region"
        aria-label={locale === "en-US" ? "Reply table" : "回复表格"}
        tabIndex={0}
      >
        <table>{children}</table>
      </div>
    );
  },
  a: ({ href, children }) => (href ? <a href={href}>{children}</a> : <>{children}</>),
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
};

const StoreAiReply = memo(function StoreAiReply({ text }: { text: string }) {
  return (
    <div className="store-ai-reply">
      <Markdown remarkPlugins={[remarkGfm, remarkBreaks]} components={replyComponents} skipHtml>
        {text}
      </Markdown>
    </div>
  );
});

const actionNames: Record<string, [string, string]> = {
  work_create: ["新增记工", "Create work record"],
  work_create_detailed: ["新增记工及收款", "Create work record and payment"],
  work_update: ["修改记工", "Edit work record"],
  work_save: ["修改记工及收款", "Edit work record and payment"],
  work_confirm_payment: ["确认收款", "Confirm payment"],
  work_remove: ["删除记工", "Delete work record"],
  work_restore: ["恢复记工", "Restore work record"],
  store_update: ["修改店铺设置", "Edit store settings"],
  store_transfer_owner: ["转让店主", "Transfer ownership"],
  store_delete: ["删除整店", "Delete store"],
  schedule_apply_weekly_dispatch: ["应用每周排班", "Apply weekly schedule"],
  schedule_remove_row: ["移除排班", "Remove roster entry"],
  cash_settle: ["结清现金", "Settle cash"],
  cash_settle_all: ["结清全部现金", "Settle all cash"],
  cash_reopen: ["重新打开现金结算", "Reopen cash settlement"],
  closing_close: ["执行日结", "Close business day"],
  closing_cancel: ["重新打开营业日", "Reopen business day"],
  settlement_confirm: ["确认员工结算", "Confirm employee settlement"],
  closing_delivery_batch: ["批量发送日结", "Send daily statements"],
  closing_delivery_member: ["发送员工日结", "Send employee statement"],
  settlement_queue_summary_delivery: ["发送结算摘要", "Send settlement summary"],
  settlement_share: ["生成结算分享链接", "Create settlement share link"],
  audit_undo: ["撤销操作", "Undo operation"],
  payroll_create: ["登记工资结算", "Record payroll settlement"],
  payroll_update: ["修改工资结算", "Edit payroll settlement"],
  payroll_remove: ["删除工资结算", "Delete payroll settlement"],
  payroll_restore: ["恢复工资结算", "Restore payroll settlement"],
};

const fieldLabels: Record<string, [string, string]> = {
  businessDate: ["营业日", "Business day"],
  dateFrom: ["开始日期", "From"],
  dateTo: ["结束日期", "To"],
  recordId: ["记工编号", "Record ID"],
  membershipId: ["员工编号", "Employee ID"],
  note: ["备注", "Note"],
  reason: ["原因", "Reason"],
  version: ["当前版本", "Current version"],
  newOwnerMembershipId: ["接任人编号", "New owner ID"],
  cashServiceCents: ["现金大费", "Cash service"],
  cardServiceCents: ["刷卡大费", "Card service"],
  cashTipCents: ["现金小费", "Cash tip"],
  cardTipCents: ["刷卡小费", "Card tip"],
  giftCardServiceCents: ["礼卡大费", "Gift card service"],
  giftCardTipCents: ["礼卡小费", "Gift card tip"],
  giftCardSerialNumber: ["礼卡编号", "Gift card number"],
  startAt: ["开始时间", "Start time"],
  endAt: ["结束时间", "End time"],
  durationMinutes: ["时长（分钟）", "Duration (minutes)"],
  serviceDurationMinutes: ["时长（分钟）", "Duration (minutes)"],
  customService: ["项目", "Service"],
  mainServiceAmountCents: ["项目金额", "Service price"],
  paymentStatus: ["付款状态", "Payment status"],
  servicePriceOptions: ["价格档", "Price option"],
  amountCents: ["金额", "Amount"],
  cashAmountCents: ["现金金额", "Cash amount"],
};

function StoreChangeCard({
  preview,
  busy,
  english,
  resolve,
  photo = false,
}: {
  preview: StorePreview;
  busy: boolean;
  english: boolean;
  photo?: boolean;
  resolve: (previewId: string, confirm: boolean, name?: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const lang = Number(english);
  const action = actionNames[preview.operation]?.[lang] ?? preview.operation.replaceAll("_", " ");
  const pending = preview.status === "PENDING";
  const dangerous = /remove|delete|transfer|_cancel$/.test(preview.operation);
  const values = { ...preview.payload.params, ...preview.payload.data };
  if (photo) {
    const { create, details, payment } = values as {
      create: Record<string, unknown>;
      details: Record<string, unknown>;
      payment?: Record<string, unknown>;
    };
    delete values.create;
    delete values.details;
    delete values.payment;
    Object.assign(values, {
      businessDate: details.businessDate,
      ...create,
      ...details,
      ...payment,
    });
    for (const key of ["employeeMembershipId", "version", "serviceItemId", "giftCardIsOnline"])
      delete values[key];
    for (const key of Object.keys(values)) {
      if (
        values[key] == null ||
        (key.endsWith("Cents") && values[key] === 0 && key !== "mainServiceAmountCents")
      )
        delete values[key];
    }
    if (!payment || !Object.keys(values).some((key) => /^(cash|card|giftCard).*Cents$/.test(key)))
      values.paymentStatus = english ? "Pending payment" : "待付款";
    if (create.durationMinutes === null) values.durationMinutes = english ? "Unknown" : "未填写";
    const custom = create.customService as
      { name: string; durationMinutes: number; amountCents: number } | undefined;
    if (custom) {
      values.customService = custom.name;
      values.durationMinutes = custom.durationMinutes;
      values.mainServiceAmountCents ??= custom.amountCents;
    }
  }
  if (preview.payload.priceOptions?.length) {
    delete values.servicePriceOptionId;
    values.servicePriceOptions = preview.payload.priceOptions.join(" / ");
  }
  return (
    <section className={`ai-preview${dangerous ? " delete" : ""}`}>
      <header>
        <div>
          <strong>{action}</strong>
          {preview.payload.targetName && <span>{preview.payload.targetName}</span>}
          {pending && (
            <span>
              {english ? "Expires at " : "到期时间 "}
              {new Date(preview.expiresAt).toLocaleTimeString(english ? "en-US" : "zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          )}
        </div>
        <em>
          {pending
            ? english
              ? "Awaiting confirmation"
              : "待确认"
            : ({
                CONSUMED: english ? "Saved" : "已执行",
                CANCELLED: english ? "Cancelled" : "已放弃",
                EXPIRED: english ? "Expired" : "已过期",
                CONFIRMED: english ? "Processing" : "执行中",
              }[preview.status] ?? preview.status)}
        </em>
      </header>
      <dl>
        {Object.entries(values).map(([key, value]) => (
          <div key={key}>
            <dt>{fieldLabels[key]?.[lang] ?? key}</dt>
            <dd>
              {typeof value === "number" && key.endsWith("Cents")
                ? formatUsdPrecise(value, english ? "en-US" : "zh-CN")
                : typeof value === "object"
                  ? JSON.stringify(value)
                  : String(value)}
            </dd>
          </div>
        ))}
      </dl>
      {pending && (
        <div className="preview-actions">
          {preview.payload.confirmName && (
            <label>
              {english ? "Type the store name to confirm" : "输入店铺名称以确认"}
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={preview.payload.confirmName}
              />
            </label>
          )}
          <button
            className={dangerous ? "danger-button" : "primary-action"}
            type="button"
            disabled={
              busy ||
              Boolean(preview.payload.confirmName && name.trim() !== preview.payload.confirmName)
            }
            onClick={() => void resolve(preview.previewId, true, name || undefined)}
          >
            {english ? "Confirm" : "确认执行"}
          </button>
          <button
            className="secondary-action"
            type="button"
            disabled={busy}
            onClick={() => void resolve(preview.previewId, false)}
          >
            {english ? "Cancel" : "放弃"}
          </button>
        </div>
      )}
    </section>
  );
}

export function StoreAiChat({
  storeId,
  timezone,
  floating = false,
  entry = "work",
  onChanged,
  start,
}: {
  storeId: string;
  timezone: string;
  floating?: boolean;
  entry?: "work" | "finance";
  onChanged?: (() => void | Promise<void>) | undefined;
  /** A first read already started for this store (see `startStoreAiChat`); if its list read failed, the chat reads again itself. */
  start?: Promise<StoreAiChatStart> | undefined;
}) {
  const { locale } = useLanguage();
  const en = locale === "en-US";
  const path = `/stores/${storeId}/ai/conversations`;
  const [chats, setChats] = useState<Chat[]>([]);
  const [id, setId] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [thumbnail, setThumbnail] = useState<string>();
  const [pending, setPending] = useState("");
  const [pendingImage, setPendingImage] = useState(false);
  const [loading, setLoading] = useState(!isPortfolioDemo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const voiceDuringComposition = useRef<string[]>([]);
  const voiceSelection = useRef<{
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
    scroll: number;
  } | null>(null);
  const retry = useRef<{
    conversationId: string;
    text: string;
    image: File | null;
    clientMessageId: string;
  } | null>(null);
  const chatsSequence = useRef(0);
  const started = useRef(start);
  const voice = useAiVoiceInput({
    storeId,
    conversationId: id,
    locale,
    onText: appendTranscript,
    onError: setError,
  });
  const processing = turns.some((turn) => turn.outcome === "PROCESSING");
  const disabled = isPortfolioDemo || busy || loading || processing;
  const voiceActive = voice.status !== "idle";
  // A reload for a new deployment waits for an unsent draft and a recording in progress. Voice transcripts and example
  // prompts fill the composer without an input event, so the page-wide edit tracking does not see them.
  const reloadHold = useRef(false);
  reloadHold.current = input.trim() !== "" || Boolean(image) || voiceActive;
  useEffect(() => registerVersionReloadBlocker(() => reloadHold.current), []);
  useEffect(() => {
    if (!image || !URL.createObjectURL) {
      setThumbnail(undefined);
      return;
    }
    const url = URL.createObjectURL(image);
    setThumbnail(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  function attachImage(file: File) {
    if (
      !storeAiImageTypes.some((type) => type === file.type) ||
      !file.size ||
      file.size > storeAiImageMaxBytes
    ) {
      setError(
        en
          ? "Choose a JPEG, PNG or WebP image up to 5 MiB."
          : "请选择不超过 5 MiB 的 JPEG、PNG 或 WebP 图片。",
      );
      return;
    }
    setError("");
    setImage(file);
  }

  function appendTranscript(text: string) {
    if (composing.current) {
      voiceDuringComposition.current.push(text);
      return;
    }
    const field = composerInput.current;
    if (
      field &&
      document.activeElement === field &&
      field.selectionStart < field.value.length &&
      field.value.length < composerMaxLength
    ) {
      voiceSelection.current ??= {
        start: field.selectionStart,
        end: field.selectionEnd,
        direction: field.selectionDirection,
        scroll: field.scrollTop,
      };
    }
    setInput((draft) => appendVoiceText(draft, text));
  }

  useLayoutEffect(() => {
    const saved = voiceSelection.current;
    voiceSelection.current = null;
    const field = composerInput.current;
    if (saved && field && document.activeElement === field) {
      field.setSelectionRange(saved.start, saved.end, saved.direction);
      field.scrollTop = saved.scroll;
    }
  }, [input]);

  useEffect(() => {
    voiceDuringComposition.current.length = 0;
  }, [storeId, id]);

  function updateHistory(value: History) {
    setTurns(value.turns);
    setNextBefore(value.nextBefore);
    requestAnimationFrame(() => scrollConversationToEnd(listRef.current));
  }

  useEffect(() => {
    if (isPortfolioDemo) return;
    const controller = new AbortController();
    const sequence = ++chatsSequence.current;
    const given = started.current?.catch(() => null);
    started.current = undefined;
    void Promise.resolve(given)
      .then((value) => value ?? startStoreAiChat(storeId, controller.signal))
      .then(({ chats: saved, latest }) => {
        if (controller.signal.aborted) return;
        if (sequence === chatsSequence.current) setChats(saved);
        if (latest && "error" in latest) throw latest.error;
        if (latest) {
          setId(latest.id);
          updateHistory(latest.history);
        }
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [storeId]);

  useEffect(() => {
    if (id && !isPortfolioDemo) browserStorage.setItem(rememberedChatKey(storeId), id);
  }, [storeId, id]);

  useEffect(() => {
    if (!processing || busy || !id) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void apiRequest<History>(`${path}/${id}`, { signal: controller.signal })
        .then((value) => {
          if (!controller.signal.aborted) updateHistory(value);
        })
        .catch(() => undefined);
    }, 6_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [path, id, processing, busy]);

  async function action(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  // The list only feeds the history picker: it is refreshed in the background, and an older answer never replaces a newer one.
  function refreshChats() {
    const sequence = ++chatsSequence.current;
    void apiRequest<Chat[]>(path)
      .then((value) => {
        if (sequence === chatsSequence.current) setChats(value);
      })
      .catch(() => undefined);
  }

  // Data the assistant changed is reloaded without holding the chat; a failed reload is still shown.
  function notifyChanged() {
    void Promise.resolve()
      .then(() => onChanged?.())
      .catch((caught) => setError(errorMessage(caught)));
  }

  async function open(startNew: boolean) {
    const selected = await apiRequest<{ id: string }>(path, { method: "POST", body: { startNew } });
    setId(selected.id);
    refreshChats();
    return selected.id;
  }

  async function send() {
    const text = input.trim();
    if (!text || disabled || voiceActive || composing.current) return;
    setInput("");
    setPending(text);
    setImage(null);
    setPendingImage(Boolean(image));
    requestAnimationFrame(() => scrollConversationToEnd(listRef.current));
    await action(async () => {
      let conversationId: string;
      let attachment: StoreAiImage | undefined;
      try {
        attachment = image ? await encodeImage(image) : undefined;
        conversationId = id || (await open(false));
      } catch (caught) {
        setInput((current) => current || text);
        setImage(image);
        throw caught;
      }
      const previous = retry.current;
      const clientMessageId =
        previous?.conversationId === conversationId &&
        previous.text === text &&
        previous.image === image
          ? previous.clientMessageId
          : crypto.randomUUID();
      retry.current = { conversationId, text, image, clientMessageId };
      let finished: Turn;
      try {
        finished = await apiRequest<Turn>(`${path}/${conversationId}/messages`, {
          method: "POST",
          body: { text, locale, clientMessageId, ...(attachment ? { image: attachment } : {}) },
        });
        retry.current = null;
      } catch (caught) {
        const history = await apiRequest<History>(`${path}/${conversationId}`).catch(() => null);
        if (history) updateHistory(history);
        if (history?.turns.some((turn) => turn.clientMessageId === clientMessageId))
          retry.current = null;
        else {
          setInput((current) => current || text);
          setImage(image);
        }
        throw caught;
      }
      setTurns((current) => [...current.filter((turn) => turn.id !== finished.id), finished]);
      requestAnimationFrame(() => scrollConversationToEnd(listRef.current));
      if (finished.result?.operation) notifyChanged();
    });
    setPending("");
    setPendingImage(false);
  }

  async function resolve(previewId: string, confirm: boolean, confirmName?: string) {
    await action(async () => {
      const preview = turns
        .flatMap((turn) => [turn.preview, ...(turn.photoPreviews ?? [])])
        .find((item) => item?.previewId === previewId);
      const route = `${path}/${id}/previews/${previewId}`;
      let failure: { reason: unknown } | null = null;
      let changed: Promise<unknown> = Promise.resolve();
      try {
        if (confirm) {
          await apiRequest(`${route}/confirm`, {
            method: "POST",
            body: { confirm: true, locale, confirmName },
          });
          if (preview?.operation === "store_delete") {
            browserStorage.removeItem("massage_note_store_id");
            window.location.replace(appHref("/"));
            return;
          }
          changed = Promise.resolve().then(() => onChanged?.());
        } else {
          await apiRequest(`${route}?locale=${locale}`, { method: "DELETE" });
        }
      } catch (caught) {
        failure = { reason: caught };
        // A failed store deletion is not followed by a history read, as before.
        if (preview?.operation === "store_delete" && confirm) throw caught;
      }
      // The history is always read again after a confirm or cancel, beside the page reload.
      const [change, history] = await Promise.allSettled([
        changed,
        apiRequest<History>(`${path}/${id}`),
      ]);
      if (history.status === "fulfilled") updateHistory(history.value);
      if (failure) throw failure.reason;
      if (change.status === "rejected") throw change.reason;
      if (history.status === "rejected") throw history.reason;
    });
  }

  const label = en ? "Message the store assistant" : "给 AI 助手的消息";
  const quick =
    entry === "finance"
      ? en
        ? ["How much did the store collect today?", "Which cash settlements remain open?"]
        : ["今天全店大费和小费是多少？", "还有谁的现金没有结清？"]
      : en
        ? ["Show today's work records", "Show this week's schedule"]
        : ["查询今天的记工", "查看本周排班"];
  return (
    <section
      className={`chat-panel store-ai-chat${floating ? " store-ai-chat--floating" : ""}`}
      aria-label={en ? "Store conversation" : "店铺助手对话"}
    >
      <div className="store-ai-chat__toolbar">
        <select
          aria-label={en ? "Conversation history" : "聊天记录"}
          value={id}
          disabled={busy || loading || !chats.length}
          onChange={(event) => {
            const selected = event.target.value;
            voice.cancelRecording();
            voiceDuringComposition.current.length = 0;
            void action(async () => {
              await apiRequest(`${path}/${selected}/select`, { method: "POST", body: {} });
              const history = await apiRequest<History>(`${path}/${selected}`);
              setId(selected);
              setImage(null);
              updateHistory(history);
            });
          }}
        >
          {!id && <option value="">{en ? "Current conversation" : "当前聊天"}</option>}
          {chats.map((chat) => (
            <option key={chat.id} value={chat.id}>
              {new Date(chat.lastMessageAt).toLocaleString(locale)}
              {chat.assistantType === "STORE"
                ? ""
                : chat.assistantType === "WORK_RECORD"
                  ? en
                    ? " · Work history"
                    : " · 记工历史"
                  : en
                    ? " · Finance history"
                    : " · 财务历史"}
            </option>
          ))}
        </select>
        <button
          className="secondary-action"
          type="button"
          disabled={isPortfolioDemo || busy || loading}
          onClick={() =>
            void action(async () => {
              voice.cancelRecording();
              voiceDuringComposition.current.length = 0;
              await open(true);
              retry.current = null;
              updateHistory({ turns: [], nextBefore: null });
              setInput("");
              setImage(null);
            })
          }
        >
          {en ? "New chat" : "新建聊天"}
        </button>
      </div>
      <div className={`chat-messages${floating ? " floating-ai-messages" : ""}`} ref={listRef}>
        {nextBefore && (
          <button
            type="button"
            className="secondary-action"
            disabled={busy}
            onClick={() =>
              void action(async () => {
                const history = await apiRequest<History>(`${path}/${id}?before=${nextBefore}`);
                setTurns((current) => [...history.turns, ...current]);
                setNextBefore(history.nextBefore);
              })
            }
          >
            {en ? "Load earlier messages" : "加载更早消息"}
          </button>
        )}
        {!loading && !turns.length && !pending && (
          <div className="store-ai-chat__empty">
            {isPortfolioDemo && (
              <p>{en ? "AI chat is unavailable in the demo." : "演示版未启用 AI 聊天。"}</p>
            )}
            {!isPortfolioDemo && (
              <div className="floating-ai-examples">
                {quick.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setInput(example);
                      composerInput.current?.focus();
                    }}
                  >
                    {example}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {turns.map((turn) => (
          <Fragment key={turn.id}>
            {turn.text && (
              <article className="chat-message user">
                <span aria-hidden="true">{en ? "You" : "你"}</span>
                <div>
                  <p>{turn.text}</p>
                  {turn.hasImage && <small>{en ? "Image attached" : "附有图片"}</small>}
                </div>
              </article>
            )}
            {(turn.answer ||
              Boolean(turn.photoPreviews?.length) ||
              turn.error ||
              turn.outcome === "INTERRUPTED" ||
              turn.outcome === "PROCESSING") && (
              <article className="chat-message assistant">
                <span aria-hidden="true">{en ? "AI" : "助"}</span>
                <div>
                  {turn.answer != null ? (
                    <StoreAiReply text={turn.answer} />
                  ) : (
                    <p>
                      {turn.error
                        ? en
                          ? "The request could not be completed. Check the current data before retrying."
                          : "本轮未能完成。请核对当前数据后重试。"
                        : turn.outcome === "PROCESSING"
                          ? en
                            ? "Processing…"
                            : "处理中…"
                          : en
                            ? "The request was interrupted."
                            : "这次处理已中断。"}
                    </p>
                  )}
                  {turn.result?.operation && (
                    <small>
                      {actionNames[turn.result.operation]?.[Number(en)] ??
                        turn.result.operation.replaceAll("_", " ")}
                    </small>
                  )}
                  {turn.preview &&
                    ("payload" in turn.preview ? (
                      <StoreChangeCard
                        key={turn.preview.previewId}
                        english={en}
                        busy={disabled}
                        preview={turn.preview}
                        resolve={resolve}
                      />
                    ) : (
                      turn.preview.status === "PENDING" && (
                        <AiPreviewCard
                          timezone={timezone}
                          preview={turn.preview}
                          busy={disabled}
                          confirm={(previewId) => resolve(previewId, true)}
                          cancel={(previewId) => resolve(previewId, false)}
                        />
                      )
                    ))}
                  {turn.photoPreviews?.map((preview) => (
                    <StoreChangeCard
                      key={preview.previewId}
                      english={en}
                      busy={disabled}
                      preview={preview}
                      resolve={resolve}
                      photo
                    />
                  ))}
                  {turn.workflow === "store_import" && (
                    <DataOperationsPanel
                      storeId={storeId}
                      memberIds={[]}
                      importOnly
                      onImported={async (previewId) => {
                        await apiRequest(`${path}/${id}/import-completed`, {
                          method: "POST",
                          body: { previewId, locale },
                        });
                        updateHistory(await apiRequest<History>(`${path}/${id}`));
                        await onChanged?.();
                      }}
                    />
                  )}
                </div>
              </article>
            )}
          </Fragment>
        ))}
        {pending && (
          <article className="chat-message user">
            <span aria-hidden="true">{en ? "You" : "你"}</span>
            <div>
              <p>{pending}</p>
              {pendingImage && <small>{en ? "Image attached" : "附有图片"}</small>}
            </div>
          </article>
        )}
        {(pending || loading) && <p role="status">{en ? "Processing…" : "处理中…"}</p>}
      </div>
      {error && (
        <p className="form-error floating-ai-error" role="alert">
          {error}
        </p>
      )}
      <form
        className={`chat-composer${floating ? " floating-ai-composer" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {image && (
          <div className="composer-attachment">
            {thumbnail && <img src={thumbnail} alt="" />}
            <span>{image.name}</span>
            <button
              className="secondary-action"
              type="button"
              disabled={busy}
              onClick={() => setImage(null)}
            >
              {en ? "Remove image" : "移除图片"}
            </button>
          </div>
        )}
        <textarea
          ref={composerInput}
          aria-label={label}
          disabled={isPortfolioDemo}
          maxLength={composerMaxLength}
          rows={floating ? 2 : 3}
          placeholder={label}
          onPaste={(event) => {
            const file = Array.from(event.clipboardData.files).find((item) =>
              item.type.startsWith("image/"),
            );
            if (!file || disabled) return;
            if (!event.clipboardData.getData("text/plain")) event.preventDefault();
            attachImage(file);
          }}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          enterKeyHint="send"
          onKeyDown={(event) => {
            // Enter sends and Shift+Enter keeps the native newline; Enter that commits an input-method candidate never sends.
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              composing.current ||
              event.keyCode === 229
            )
              return;
            event.preventDefault();
            void send();
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
            const transcripts = voiceDuringComposition.current.splice(0);
            if (transcripts.length) queueMicrotask(() => transcripts.forEach(appendTranscript));
          }}
        />
        <div>
          <span>
            {input.length > 0 &&
              `${input.length.toLocaleString(locale)}/${composerMaxLength.toLocaleString(locale)}`}
          </span>
          <div className="composer-actions">
            <input
              hidden
              ref={imageInput}
              type="file"
              accept={storeAiImageTypes.join(",")}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) attachImage(file);
              }}
            />
            <button
              className="secondary-action"
              type="button"
              disabled={disabled}
              onClick={() => imageInput.current?.click()}
              title={en ? "JPEG, PNG or WebP · up to 5 MiB" : "JPEG、PNG 或 WebP · 不超过 5 MiB"}
            >
              {en ? "Attach image" : "添加图片"}
            </button>
            <button
              className={`voice-button${voice.status === "recording" ? " recording" : ""}`}
              type="button"
              disabled={voice.status === "finishing" || (disabled && !voiceActive)}
              onClick={
                voice.status === "recording"
                  ? voice.stopRecording
                  : voice.status === "starting"
                    ? voice.cancelRecording
                    : () => void voice.startRecording()
              }
            >
              {voice.status === "finishing"
                ? en
                  ? "Transcribing…"
                  : "正在转写…"
                : voice.status === "starting"
                  ? en
                    ? "Cancel recording"
                    : "取消录音"
                  : voice.status === "recording"
                    ? en
                      ? "Stop recording"
                      : "停止录音"
                    : en
                      ? "Record audio"
                      : "语音输入"}
            </button>
            <button
              className="primary-action"
              type="submit"
              disabled={disabled || voiceActive || !input.trim()}
            >
              {en ? "Send" : "发送"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
