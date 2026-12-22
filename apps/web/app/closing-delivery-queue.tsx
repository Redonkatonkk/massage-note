"use client";

import { useDecision } from "./decision-dialog";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ClosingDeliveryItem, ClosingDeliveryList, ClosingDeliveryStatus } from "../lib/types";
import { useLanguage } from "./language-provider";
import { MobileDataCard, RecordFacts, ResponsiveDataView } from "./ui/responsive-data-view";
import {
  messagesDeliveryNotice,
  messagesSubmittedLabel,
  messagesNeedsReviewLabel,
  messagesReceiptLabel,
  messagesStatusClass,
  messagesReceiptError,
} from "../lib/messages-delivery";
import { useNativeDialog } from "./use-native-dialog";

const statusLabels: Record<ClosingDeliveryStatus, string> = {
  QUEUED: "排队",
  CLAIMED: "发送中",
  SENT: messagesSubmittedLabel,
  FAILED: "失败",
  CANCELLED: "已取消",
};

const formatTime = (value: string | null) =>
  value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";

interface ClosingDeliveryQueueProps {
  value: ClosingDeliveryList;
  busy: boolean;
  onCancel: (delivery: ClosingDeliveryItem) => void;
  expanded?: boolean;
}

export function ClosingDeliveryQueue({
  value,
  busy,
  onCancel,
  expanded = false,
}: ClosingDeliveryQueueProps) {
  const decision = useDecision();
  const deliveries = value.deliveries;
  if (deliveries.length === 0) return null;
  const cancelAction = (item: ClosingDeliveryItem) =>
    item.status === "QUEUED" ? (
      <button
        className="table-action danger"
        type="button"
        disabled={busy}
        onClick={async () => {
          if (
            await decision.confirm(`确认取消 ${item.membership.displayName} 的这条短信发送任务？`)
          )
            onCancel(item);
        }}
      >
        取消发送
      </button>
    ) : null;

  return (
    <div className="closing-delivery-queue">
      <details className="delivery-queue-details" open={expanded || undefined}>
        <summary>
          <span className="delivery-status-strip" aria-label="员工小结发送状态">
            {(Object.keys(statusLabels) as ClosingDeliveryStatus[]).map((status) => {
              const count = deliveries.filter(
                (item) => item.status === status && !messagesReceiptLabel(item),
              ).length;
              return count > 0 ? (
                <span key={status}>
                  {statusLabels[status]} <strong>{count}</strong>
                </span>
              ) : null;
            })}
            {["已送达", "已发出·未确认送达", messagesNeedsReviewLabel].map((label) => {
              const count = deliveries.filter(
                (item) => messagesReceiptLabel(item) === label,
              ).length;
              return count > 0 ? (
                <span key={label}>
                  {label} <strong>{count}</strong>
                </span>
              ) : null;
            })}
          </span>
          <span className="delivery-queue-summary-label">查看短信队列详情</span>
        </summary>
        <p className="delivery-status-note">{messagesDeliveryNotice}</p>
        <ResponsiveDataView
          desktop={
            <div className="table-scroll">
              <table className="data-table delivery-queue-table">
                <thead>
                  <tr>
                    <th>员工</th>
                    <th>接收号码</th>
                    <th>日结</th>
                    <th>类型</th>
                    <th>语言</th>
                    <th>状态</th>
                    <th>尝试</th>
                    <th>排队时间</th>
                    <th>提交时间／错误</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.membership.displayName}</strong>
                      </td>
                      <td
                        className={
                          item.recipientPhoneE164 ? "delivery-phone" : "delivery-phone invalid"
                        }
                      >
                        {item.recipientPhoneE164 || "号码缺失"}
                      </td>
                      <td>{item.closing ? `第 ${item.closing.cycleNo} 次` : "未日结"}</td>
                      <td>{item.kind === "INITIAL" ? "首次" : "补发"}</td>
                      <td>{item.locale === "zh_CN" ? "中文" : "English"}</td>
                      <td>
                        <span
                          key={`${item.status}:${messagesReceiptLabel(item) ?? ""}`}
                          data-motion-change
                          className={`delivery-row-status ${messagesStatusClass(item)}`}
                        >
                          {messagesReceiptLabel(item) ?? statusLabels[item.status]}
                        </span>
                      </td>
                      <td>{item.attemptCount}</td>
                      <td>{formatTime(item.createdAt)}</td>
                      <td>
                        {messagesReceiptError(item) ||
                          (item.status === "SENT" ? formatTime(item.sentAt) : "—")}
                      </td>
                      <td>{cancelAction(item) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          }
        >
          <ul className="mobile-data-list">
            {deliveries.map((item) => (
              <li key={item.id}>
                <MobileDataCard
                  title={item.membership.displayName}
                  subtitle={`${item.closing ? `第 ${item.closing.cycleNo} 次日结` : "未日结"} · ${item.kind === "INITIAL" ? "首次" : "补发"}`}
                  status={
                    <span
                      key={`${item.status}:${messagesReceiptLabel(item) ?? ""}`}
                      data-motion-change
                      className={`delivery-row-status ${messagesStatusClass(item)}`}
                    >
                      {messagesReceiptLabel(item) ?? statusLabels[item.status]}
                    </span>
                  }
                  actions={cancelAction(item)}
                >
                  <RecordFacts
                    items={[
                      {
                        label: "接收号码",
                        value: (
                          <span
                            className={
                              item.recipientPhoneE164 ? "delivery-phone" : "delivery-phone invalid"
                            }
                          >
                            {item.recipientPhoneE164 || "号码缺失"}
                          </span>
                        ),
                      },
                      { label: "语言", value: item.locale === "zh_CN" ? "中文" : "English" },
                    ]}
                  />
                  {messagesReceiptError(item) && (
                    <p className="form-error">{messagesReceiptError(item)}</p>
                  )}
                  <details className="mobile-data-card__details">
                    <summary>发送详情</summary>
                    <RecordFacts
                      items={[
                        { label: "排队时间", value: formatTime(item.createdAt) },
                        { label: "提交时间", value: formatTime(item.sentAt) },
                        { label: "尝试", value: item.attemptCount },
                      ]}
                    />
                  </details>
                </MobileDataCard>
              </li>
            ))}
          </ul>
        </ResponsiveDataView>
      </details>
    </div>
  );
}

export function ClosingDeliveryQueueButton({
  compact = false,
  ...props
}: ClosingDeliveryQueueProps & { compact?: boolean }) {
  const { t } = useLanguage();
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  // Resolve the portal target only after hydration and keep the modal at body level.
  useEffect(() => setPortalTarget(document.body), []);
  const sentCount = props.value.deliveries.filter(
    (item) => item.status === "SENT" || item.deliveryStatus === "DELIVERED",
  ).length;
  const sentLabel = `${t("已提交")} ${sentCount}`;

  return (
    <>
      <button
        className="secondary-action board-closing-action"
        type="button"
        aria-label={`${t("短信队列")} · ${sentLabel}`}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <span>短信队列</span>
        {compact ? (
          <strong className="delivery-sent-count" aria-hidden="true" title={sentLabel}>
            {sentCount}
          </strong>
        ) : (
          <>
            {" "}
            · <span>已提交</span> <strong>{sentCount}</strong>
          </>
        )}
      </button>
      {portalTarget &&
        createPortal(
          <dialog
            ref={dialogRef}
            className="board-delivery-dialog"
            aria-label="短信发送队列详情"
            onCancel={(event) => {
              event.preventDefault();
              closeDialog();
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) closeDialog();
            }}
          >
            <div className="modal-heading">
              <h2>短信发送队列详情</h2>
              <button className="close-button" type="button" onClick={closeDialog}>
                关闭
              </button>
            </div>
            {props.value.deliveries.length === 0 ? (
              <p>还没有短信发送记录。</p>
            ) : (
              <ClosingDeliveryQueue {...props} expanded />
            )}
          </dialog>,
          portalTarget,
        )}
    </>
  );
}
