"use client";

import { appHref } from "../../lib/demo-mode";

import { browserStorage } from "../../lib/browser-storage";
import { useEffect, useState } from "react";
import { apiRequest, errorMessage } from "../../lib/api";
import { useStoreRealtime } from "../../lib/realtime";
import type { MeResponse, MembershipSummary } from "../../lib/types";
import { useLanguage } from "../language-provider";
import { StoreAiChat } from "../store-ai-chat";

export function AssistantPageClient() {
  const { locale, t } = useLanguage();
  const [membership, setMembership] = useState<MembershipSummary | null>(null);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const realtimeState = useStoreRealtime(membership?.store.id, () => undefined);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<MeResponse>("/me", { signal: controller.signal }).then((profile) => {
      if (controller.signal.aborted) return;
      const requestedStore = new URL(window.location.href).searchParams.get("store");
      const selected = profile.memberships.find((item) => item.store.id === requestedStore) ?? profile.memberships.find((item) => item.store.id === browserStorage.getItem("massage_note_store_id")) ?? profile.memberships[0];
      if (!selected) window.location.replace(appHref("/")); else setMembership(selected);
    }).catch((caught) => {
      if (controller.signal.aborted) return;
      if ((caught as { status?: number }).status === 401) window.location.replace(appHref("/login"));
      else setStartupError(errorMessage(caught));
    });
    return () => controller.abort();
  }, [startupAttempt]);
  if (!membership) return <main className="center-page">
    {startupError !== null ? <section className="error-card">
      <h1>{t("暂时无法打开 AI 助手")}</h1>
      <p role="alert">{startupError}</p>
      <button className="primary-action" type="button" onClick={() => { setStartupError(null); setStartupAttempt(attempt => attempt + 1); }}>
        {locale === "en-US" ? "Retry" : "重试"}
      </button>
    </section> : <div className="loading-card" role="status"><span className="spinner" aria-hidden="true" /><strong>{t("正在打开 AI 助手…")}</strong></div>}
  </main>;
  const english = locale === "en-US";
  return <main className="app-shell assistant-shell">
    <header className="topbar"><div><p className="eyebrow">{membership.store.name}</p>
      <h1>{english ? "AI Assistant" : "AI 助手"}</h1>
      <span className={`sync-status ${realtimeState === "网络已断开" ? "offline" : ""}`}>{realtimeState}</span>
    </div><a className="store-switcher header-link" href={appHref("/")}>{english ? "Back to today's records" : "返回今日记工"}</a></header>
    <StoreAiChat key={membership.store.id} storeId={membership.store.id} timezone={membership.store.timezone} />
  </main>;
}
