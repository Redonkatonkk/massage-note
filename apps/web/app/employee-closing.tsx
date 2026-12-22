"use client";

import { useAutoDismissState } from "./use-auto-dismiss-state";

import { useEffect, useRef, useState } from "react";
import { useOverlayExitRef } from "./ui/interaction-motion";
import { apiRequest, errorMessage } from "../lib/api";
import { EmployeeClosingStatement } from "./employee-closing-statement";
import {
  generateEmployeeClosingImage,
  type GeneratedClosingImage,
} from "../lib/employee-closing-image";
import { formatUsdPrecise } from "../lib/money";
import { dailyCashDueCents, isDailyCashSettled } from "../lib/payroll-settlement";
import type { EmployeeClosingPreview } from "../lib/types";
import { createRefreshQueue } from "../lib/refresh-queue";
import { useStoreRealtime } from "../lib/realtime";
import { isBoardIndependentChange } from "../lib/realtime-scope";
import { useLanguage } from "./language-provider";

interface EmployeeClosingSummaryProps {
  preview: EmployeeClosingPreview;
  refreshPreview?: () => Promise<void>;
  canSend?: boolean;
  onSettlementChanged?: (() => Promise<void>) | undefined;
}

interface EmployeeClosingModalProps {
  storeId: string;
  businessDate: string;
  membershipId: string;
  displayName: string;
  canSend?: boolean;
  onSettlementChanged?: (() => Promise<void>) | undefined;
  onClose: () => void;
}

function downloadImage(image: GeneratedClosingImage) {
  const link = document.createElement("a");
  link.href = image.url;
  link.download = image.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function EmployeeClosingSummary({
  preview: initialPreview,
  refreshPreview,
  canSend = false,
  onSettlementChanged,
}: EmployeeClosingSummaryProps) {
  const [preview, setPreview] = useState(initialPreview);
  useEffect(() => {
    setPreview(initialPreview);
  }, [initialPreview]);
  const { locale, t } = useLanguage();
  const generationContext = useRef({ preview, locale });
  generationContext.current = { preview, locale };
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<GeneratedClosingImage | null>(null);
  const [imageMessage, setImageMessage] = useAutoDismissState("");
  const [imageError, setImageError] = useAutoDismissState("");
  const [sending, setSending] = useState(false);
  const [cashSettlement, setCashSettlement] = useState(preview.cashSettlement);
  const [settlingCash, setSettlingCash] = useState(false);
  const cashSettled = isDailyCashSettled(cashSettlement.status, preview.payout);

  useEffect(() => {
    setCashSettlement(preview.cashSettlement);
  }, [preview]);

  async function reloadPreview() {
    if (refreshPreview) return refreshPreview();
    const latest = await apiRequest<EmployeeClosingPreview>(
      `/stores/${preview.storeId}/closings/${preview.businessDate}/members/${preview.employee.membershipId}/preview`,
    );
    setPreview(latest);
  }

  async function settleCash(action: () => Promise<void>) {
    setSettlingCash(true);
    setImageError("");
    try {
      await action();
      await Promise.all([reloadPreview(), onSettlementChanged?.()]);
    } catch (caught) {
      setImageError(errorMessage(caught));
      await reloadPreview().catch(() => {});
    } finally {
      setSettlingCash(false);
    }
  }

  function toggleCashSettlement() {
    return settleCash(async () => {
      const result = await apiRequest<EmployeeClosingPreview["cashSettlement"]>(
        `/stores/${preview.storeId}/cash-settlements/${preview.businessDate}/${preview.employee.membershipId}/${cashSettled ? "reopen" : "settle"}`,
        {
          method: "POST",
          idempotent: true,
          body: cashSettled
            ? { version: cashSettlement.version }
            : {
                version: cashSettlement.version,
                dailySettlementEnabled: preview.dailySettlementEnabled ?? false,
                payoutRevision: preview.payout?.revision,
              },
        },
      );
      setCashSettlement(
        cashSettled
          ? result
          : {
              ...result,
              settledCashCents: (cashSettlement.settledCashCents ?? 0) + cashDue,
            },
      );
    });
  }

  useEffect(
    () => () => {
      if (generated) URL.revokeObjectURL(generated.url);
    },
    [generated],
  );

  useEffect(() => {
    setGenerated(null);
    setImageMessage("");
    setImageError("");
  }, [locale, preview]);

  async function createImage() {
    setGenerating(true);
    setImageError("");
    setImageMessage("");
    try {
      const next = await generateEmployeeClosingImage(preview, locale);
      if (
        generationContext.current.preview !== preview ||
        generationContext.current.locale !== locale
      ) {
        URL.revokeObjectURL(next.url);
        return;
      }
      setGenerated(next);
      setImageMessage(`已按当前设备宽度生成 ${next.width} × ${next.height} PNG`);
    } catch (caught) {
      setImageError(errorMessage(caught));
    } finally {
      setGenerating(false);
    }
  }

  async function saveImage() {
    if (!generated) return;
    setImageError("");
    try {
      const file = new File([generated.blob], generated.fileName, { type: "image/png" });
      if (
        typeof navigator.share === "function" &&
        (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({
          files: [file],
          title: t(`${preview.employee.displayName} ${preview.businessDate} 个人日结`),
          text: t("个人日结图片"),
        });
        setImageMessage("已打开系统分享菜单；请选择“存储图像”保存到相册");
        return;
      }
      downloadImage(generated);
      setImageMessage("当前浏览器不支持直接写入相册，已下载 PNG 图片");
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      downloadImage(generated);
      setImageMessage("系统分享不可用，已改为下载 PNG 图片");
    }
  }

  async function sendToEmployee() {
    setSending(true);
    setImageError("");
    try {
      await apiRequest(
        `/stores/${preview.storeId}/closings/${preview.businessDate}/deliveries/members/${preview.employee.membershipId}`,
        { method: "POST", idempotent: true },
      );
      setImageMessage("已加入 Mac 信息发送队列，可在全店日结页面查看发送状态");
    } catch (caught) {
      setImageError(errorMessage(caught));
    } finally {
      setSending(false);
    }
  }

  const employee = preview.employee;
  const legacyDue =
    preview.payout?.legacyDailyCashCents ??
    (preview.dailySettlementEnabled
      ? (preview.dailySettlementPayoutCents ?? 0)
      : employee.cashLargeFeeDividendCents);
  const cashDue = dailyCashDueCents(cashSettlement.status, legacyDue, preview.payout);
  const cashLabel = t(cashSettled ? "已结现金" : "今日应发现金");
  const cashAmount = cashSettled ? (cashSettlement.settledCashCents ?? legacyDue) : cashDue;
  return (
    <section className="employee-closing-card" aria-label={`${employee.displayName}个人日结`}>
      <div className="employee-closing-toolbar">
        <section className="employee-closing-handoff" aria-label={cashLabel}>
          <article aria-live="polite">
            <span>{cashLabel}</span>
            <strong>{formatUsdPrecise(cashAmount, locale)}</strong>
          </article>
          {canSend && preview.records.length > 0 && (
            <button
              className={cashSettled ? "secondary-action" : "primary-action"}
              type="button"
              disabled={settlingCash}
              data-motion-busy={settlingCash}
              onClick={() => void toggleCashSettlement()}
            >
              {t(settlingCash ? "正在保存…" : cashSettled ? "取消已结现金" : "已结现金")}
            </button>
          )}
        </section>
        <div className="employee-closing-image-actions">
          <button
            className="primary-action"
            type="button"
            disabled={generating}
            data-motion-busy={generating}
            onClick={() => void createImage()}
          >
            {generating ? "正在生成…" : generated ? "重新生成图片" : "生成日结图片"}
          </button>
          {generated && (
            <button className="secondary-action" type="button" onClick={() => void saveImage()}>
              保存到相册 / 分享
            </button>
          )}
          {canSend && (
            <button
              className="secondary-action"
              type="button"
              disabled={sending}
              data-motion-busy={sending}
              onClick={() => void sendToEmployee()}
            >
              {sending ? "正在排队…" : "短信发送给员工"}
            </button>
          )}
        </div>
        {imageMessage && (
          <p className="employee-closing-image-message" data-motion-content role="status">
            {imageMessage}
          </p>
        )}
        {imageError && (
          <p className="form-error" role="alert">
            {imageError}
          </p>
        )}
      </div>
      <EmployeeClosingStatement snapshot={preview} locale={locale} />

      {generated && (
        <figure className="employee-closing-image-preview" data-motion-content>
          <img src={generated.url} alt={`${employee.displayName}的个人日结图片预览`} />
          <figcaption>图片包含全部逐笔记工；手机可通过系统分享菜单保存到相册。</figcaption>
        </figure>
      )}
    </section>
  );
}

export function EmployeeClosingModal(props: EmployeeClosingModalProps) {
  return (
    <ScopedClosingModal
      key={`${props.storeId}:${props.businessDate}:${props.membershipId}`}
      {...props}
    />
  );
}

function ScopedClosingModal({
  storeId,
  businessDate,
  membershipId,
  displayName,
  canSend = false,
  onSettlementChanged,
  onClose,
}: EmployeeClosingModalProps) {
  const panelRef = useOverlayExitRef<HTMLElement>();
  const [preview, setPreview] = useState<EmployeeClosingPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const queue = useRef<ReturnType<typeof createRefreshQueue> | null>(null);
  const refreshPreview = () => queue.current?.request() ?? Promise.resolve();

  useEffect(() => {
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    let active = true;
    const refresh = createRefreshQueue(async () => {
      try {
        const latest = await apiRequest<EmployeeClosingPreview>(
          `/stores/${storeId}/closings/${businessDate}/members/${membershipId}/preview`,
          { timeoutMs: 15_000 /* refreshReadTimeoutMs */ },
        );
        if (active) {
          setPreview(latest);
          setError("");
        }
      } catch (caught) {
        if (active) setError(errorMessage(caught));
        throw caught;
      } finally {
        if (active) setLoading(false);
      }
    });
    queue.current = refresh;
    void refresh.request().catch(() => {});
    return () => {
      active = false;
      refresh.dispose();
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [businessDate, membershipId, storeId]);
  // The effect above makes the first read. Delivery receipts, share links and other entities the preview does not read
  // (about twenty receipts follow each closing) do not re-read it.
  useStoreRealtime(
    storeId,
    (change) => (isBoardIndependentChange(change) ? undefined : refreshPreview()),
    { initialRead: false },
  );

  return (
    <div className="modal-backdrop employee-closing-backdrop" role="presentation">
      <section
        ref={panelRef}
        className="employee-closing-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="employee-closing-title"
      >
        <div className="modal-heading employee-closing-modal-heading">
          <div>
            <p className="eyebrow">个人日结</p>
            <h2 id="employee-closing-title">{displayName}</h2>
          </div>
          <button className="close-button" type="button" onClick={onClose}>
            关闭
          </button>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}{" "}
            <button
              type="button"
              className="secondary-action compact"
              onClick={() => void refreshPreview().catch(() => {})}
            >
              重新加载
            </button>
          </p>
        )}
        {!preview && loading && (
          <div className="loading-card">
            <span className="spinner" />
            <strong>正在核对个人日结…</strong>
          </div>
        )}
        {preview && (
          <EmployeeClosingSummary
            preview={preview}
            refreshPreview={refreshPreview}
            canSend={canSend}
            onSettlementChanged={onSettlementChanged}
          />
        )}
      </section>
    </div>
  );
}
