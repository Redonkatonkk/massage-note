"use client";

import { useDecision } from "./decision-dialog";

import { useAutoDismissState } from "./use-auto-dismiss-state";

import { useEffect, useRef, useState } from "react";
import type { LostCustomer } from "@massage-note/contracts";
import { ApiError, apiRequest, errorMessage } from "../lib/api";
import { createRefreshQueue } from "../lib/refresh-queue";
import { useStoreRealtime } from "../lib/realtime";
import { lostCustomersNeedRefresh } from "../lib/realtime-scope";
import { currentStoreTime, formatWorkTime } from "../lib/time";
import { useLanguage } from "./language-provider";
import { WorkTimeInput } from "./work-time-input";
import { UiIcon } from "./ui/primitives";

// The board keys this component by store/date so an old request cannot change a new day's state.
export function LostCustomers({
  storeId,
  businessDate,
  canEdit,
}: {
  storeId: string;
  businessDate: string;
  canEdit: boolean;
}) {
  const decision = useDecision();
  const { locale } = useLanguage();
  const t = (zh: string, en: string) => (locale === "en-US" ? en : zh);
  const [records, setRecords] = useState<LostCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadNotice, setLoadNotice] = useAutoDismissState("");
  const [error, setError] = useAutoDismissState("");
  const [notice, setNotice] = useAutoDismissState("");
  const [editing, setEditing] = useState<LostCustomer | null | undefined>();
  const [time, setTime] = useState("");
  const [customerCount, setCustomerCount] = useState("1");
  const countValid =
    /^\d+$/.test(customerCount) && Number(customerCount) >= 1 && Number(customerCount) <= 999;
  const totalCustomers = records.reduce((sum, record) => sum + record.customerCount, 0);
  const [note, setNote] = useState("");
  const [isWalkIn, setIsWalkIn] = useState(false);
  const [valid, setValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const alive = useRef(false);
  const queue = useRef<ReturnType<typeof createRefreshQueue> | null>(null);
  const path = `/stores/${storeId}/lost-customers`;

  useEffect(() => {
    let active = true;
    alive.current = true;
    const refresh = createRefreshQueue(async () => {
      try {
        const result = await apiRequest<LostCustomer[]>(`${path}?businessDate=${businessDate}`, {
          timeoutMs: 15_000 /* refreshReadTimeoutMs */,
        });
        if (active) {
          setRecords(result);
          setLoadError("");
          setLoadNotice("");
        }
      } catch (caught) {
        if (active) {
          const message = errorMessage(caught);
          setLoadError(message);
          setLoadNotice(message);
        }
      } finally {
        if (active) setLoading(false);
      }
    });
    queue.current = refresh;
    void refresh.request();
    return () => {
      active = false;
      alive.current = false;
      refresh.dispose();
    };
  }, [path, businessDate]);
  // The mount read above is the first read; realtime only re-reads for changes this date's list can show.
  useStoreRealtime(
    storeId,
    (change) => {
      if (lostCustomersNeedRefresh(change, businessDate)) return queue.current?.request();
    },
    { initialRead: false },
  );

  function open(record: LostCustomer | null) {
    setEditing(record);
    setCustomerCount(String(record?.customerCount ?? 1));
    setNote(record?.note ?? "");
    setIsWalkIn(record?.isWalkIn ?? false);
    setTime(
      record?.occurredTime ?? currentStoreTime(Intl.DateTimeFormat().resolvedOptions().timeZone),
    );
    setValid(true);
    setError("");
    setNotice("");
  }

  async function save(remove = false) {
    if (saving.current || !canEdit || editing === undefined || (!remove && (!valid || !countValid)))
      return;
    if (
      remove &&
      (!editing ||
        !(await decision.confirm(
          t("确认删除这条跑客记录吗？", "Delete this lost customer record?"),
        )))
    )
      return;
    saving.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiRequest(editing ? `${path}/${editing.id}` : path, {
        method: remove ? "DELETE" : editing ? "PATCH" : "POST",
        idempotent: true,
        body: remove
          ? { version: editing!.version }
          : editing
            ? {
                version: editing.version,
                occurredTime: time,
                note,
                customerCount: Number(customerCount),
                isWalkIn,
              }
            : {
                businessDate,
                occurredTime: time,
                note,
                customerCount: Number(customerCount),
                isWalkIn,
              },
      });
      if (!alive.current) return;
      setEditing(undefined);
      setNotice(
        remove
          ? t("跑客记录已删除", "Lost customer record deleted")
          : t("跑客记录已保存", "Lost customer record saved"),
      );
      await queue.current?.request();
    } catch (caught) {
      if (!alive.current) return;
      if (caught instanceof ApiError && caught.status === 409) {
        setEditing(undefined);
        setError(
          t(
            "记录或营业日状态已变化，请刷新后重新核对。",
            "The record or business day changed. Refresh and review before trying again.",
          ),
        );
        await queue.current?.request();
      } else setError(errorMessage(caught));
    } finally {
      saving.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return (
    <section
      className="board-panel lost-customers"
      data-empty={!loading && !loadError && records.length === 0}
      aria-label={t("跑客记录", "Lost customers")}
    >
      <header className="gift-card-sales__compact-header">
        <div className="lost-customers__heading">
          <h2>{t("跑客记录", "Lost customers")}</h2>
          <p>
            {loading
              ? t("正在加载…", "Loading…")
              : t(
                  `${totalCustomers} 位 · ${records.length} 条记录`,
                  `${totalCustomers} ${totalCustomers === 1 ? "customer" : "customers"} · ${records.length} ${records.length === 1 ? "record" : "records"}`,
                )}
          </p>
        </div>
        {canEdit && (
          <button
            className="secondary-action compact"
            type="button"
            disabled={busy || loading || !!loadError}
            onClick={() => open(null)}
          >
            ＋ {t("记录跑客", "Record lost customer")}
          </button>
        )}
      </header>
      {loadError && (
        <p
          className={loadNotice ? "form-error" : undefined}
          role={loadNotice ? "alert" : undefined}
        >
          {loadNotice}{" "}
          <button
            className="table-action"
            type="button"
            onClick={() => void queue.current?.request()}
          >
            {t("重试", "Retry")}
          </button>
        </p>
      )}
      {records.length > 0 && (
        <ul className="lost-customers__list">
          {records.map((record) => (
            <li key={record.id}>
              <button
                className={record.isWalkIn ? "lost-customer-card--walk-in" : undefined}
                type="button"
                disabled={!canEdit || busy}
                onClick={() => open(record)}
                aria-label={
                  t(
                    `${canEdit ? "修改" : "查看"} ${formatWorkTime(record.occurredTime)} 的跑客记录`,
                    `${canEdit ? "Edit" : "View"} lost customer at ${formatWorkTime(record.occurredTime)}`,
                  ) + (record.isWalkIn ? " · Walk-in" : "")
                }
              >
                {record.isWalkIn && (
                  <span
                    className="lost-customers__walk-in-icon"
                    title={t("Walk-in（直接到店）", "Walk-in")}
                    aria-hidden="true"
                  >
                    <UiIcon name="walk-in" />
                  </span>
                )}
                <time dateTime={`${businessDate}T${record.occurredTime}`}>
                  {formatWorkTime(record.occurredTime)}
                </time>
                <span>
                  {t(
                    `${record.customerCount} 位`,
                    `${record.customerCount} ${record.customerCount === 1 ? "customer" : "customers"}`,
                  )}
                </span>
                {record.note && <span className="lost-customers__note">{record.note}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing !== undefined && canEdit && (
        <form
          className="lost-customers__form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label htmlFor="lost-customer-time">
            {t("跑客时间", "Time customer left")}
            <WorkTimeInput
              id="lost-customer-time"
              value={time}
              onChange={setTime}
              onValidityChange={setValid}
            />
          </label>
          <label htmlFor="lost-customer-count">
            {t("客人数", "Number of customers")}
            <input
              id="lost-customer-count"
              type="number"
              inputMode="numeric"
              min={1}
              max={999}
              step={1}
              required
              value={customerCount}
              disabled={busy}
              onChange={(event) => setCustomerCount(event.target.value)}
            />
          </label>
          <button
            className="secondary-action compact lost-customers__walk-in-toggle"
            type="button"
            aria-pressed={isWalkIn}
            disabled={busy}
            onClick={() => setIsWalkIn((current) => !current)}
          >
            <UiIcon name="walk-in" />
            Walk-in
          </button>
          <label htmlFor="lost-customer-note">
            {t("备注（可选）", "Note (optional)")}
            <textarea
              id="lost-customer-note"
              rows={2}
              maxLength={500}
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("例如：等待时间太长", "For example: wait was too long")}
            />
          </label>
          <div className="lost-customers__actions">
            <button
              className="primary-action compact"
              type="submit"
              disabled={busy || !valid || !countValid}
            >
              {busy ? t("保存中…", "Saving…") : t("保存", "Save")}
            </button>
            <button
              className="secondary-action compact"
              type="button"
              disabled={busy}
              onClick={() => setEditing(undefined)}
            >
              {t("取消", "Cancel")}
            </button>
            {editing && (
              <button
                className="danger-action compact"
                type="button"
                disabled={busy}
                onClick={() => void save(true)}
              >
                {t("删除", "Delete")}
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success-banner" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
