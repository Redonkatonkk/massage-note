"use client";

import { useEffect, useRef, useState } from "react";
import { useOverlayExitRef } from "./ui/interaction-motion";
import { createPortal } from "react-dom";
import { useLanguage } from "./language-provider";
import { StoreAiChat } from "./store-ai-chat";
import { UiIcon } from "./ui/primitives";

type AssistantType = "work" | "finance";
export function FloatingAiAssistant({
  storeId,
  timezone,
  type,
  onWorkChanged,
}: {
  storeId: string;
  timezone: string;
  type: AssistantType;
  onWorkChanged?: (() => Promise<void>) | undefined;
}) {
  const { locale } = useLanguage();
  const english = locale === "en-US";
  const title = english ? "Store AI Assistant" : "店铺 AI 助手";
  const [open, setOpen] = useState(false);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useOverlayExitRef<HTMLElement>(undefined, false);
  const viewportTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  useEffect(() => {
    if (!open || !rootRef.current) return;
    const root = rootRef.current;
    const viewport = window.visualViewport;
    const syncViewport = () => {
      const height = Math.round(viewport?.height ?? window.innerHeight);
      const offsetTop = Math.round(viewport?.offsetTop ?? 0);
      root.style.setProperty("--ai-visual-viewport-height", `${height}px`);
      root.style.setProperty("--ai-visual-viewport-top", `${offsetTop}px`);
    };
    const scheduleViewportRecovery = () => {
      viewportTimersRef.current.forEach(clearTimeout);
      viewportTimersRef.current = [0, 120, 320, 700].map((delay) =>
        setTimeout(syncViewport, delay),
      );
    };
    syncViewport();
    viewport?.addEventListener("resize", syncViewport);
    viewport?.addEventListener("scroll", syncViewport);
    window.addEventListener("resize", syncViewport);
    window.addEventListener("orientationchange", scheduleViewportRecovery);
    root.addEventListener("focusout", scheduleViewportRecovery);
    return () => {
      viewportTimersRef.current.forEach(clearTimeout);
      viewportTimersRef.current = [];
      viewport?.removeEventListener("resize", syncViewport);
      viewport?.removeEventListener("scroll", syncViewport);
      window.removeEventListener("resize", syncViewport);
      window.removeEventListener("orientationchange", scheduleViewportRecovery);
      root.removeEventListener("focusout", scheduleViewportRecovery);
      root.style.removeProperty("--ai-visual-viewport-height");
      root.style.removeProperty("--ai-visual-viewport-top");
    };
  }, [open]);

  function close() {
    setOpen(false);
    launcherRef.current?.focus();
  }

  return (
    <>
      {open &&
        createPortal(
          <div ref={rootRef} className="ai-dialog-root">
            <section
              ref={panelRef}
              id={`floating-ai-${type}`}
              className="floating-ai-dialog shared-ai-dialog"
              role="dialog"
              aria-label={title}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  close();
                }
              }}
            >
              <header className="floating-ai-heading">
                <div>
                  <UiIcon name="sparkles" />
                  <strong>{title}</strong>
                </div>
                <button
                  type="button"
                  aria-label={english ? "Close AI assistant" : "关闭 AI 助手"}
                  onClick={close}
                >
                  ×
                </button>
              </header>
              <StoreAiChat
                key={storeId}
                storeId={storeId}
                timezone={timezone}
                floating
                entry={type}
                onChanged={onWorkChanged}
              />
            </section>
          </div>,
          document.body,
        )}
      <button
        ref={launcherRef}
        className={`bottom-nav__item app-nav-ai${open ? " bottom-nav__item--active" : ""}`}
        type="button"
        aria-controls={`floating-ai-${type}`}
        aria-expanded={open}
        aria-label={title}
        title={title}
        onClick={() => {
          if (open) close();
          else setOpen(true);
        }}
      >
        <UiIcon name="sparkles" />
        <span className="app-nav-label">{english ? "AI Assistant" : "AI 助手"}</span>
      </button>
    </>
  );
}
