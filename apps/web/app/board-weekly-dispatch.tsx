"use client";

import { useAutoDismissState } from "./use-auto-dismiss-state";
import { useEffect, useRef, useState } from "react";
import { apiRequest, errorMessage } from "../lib/api";
import { useLanguage } from "./language-provider";
import type {
  StoreMember,
  WeeklyDispatchConfig,
  WeeklyDispatchDay,
  WeeklyDispatchSchedule,
} from "../lib/types";
import { useNativeDialog } from "./use-native-dialog";
import { useListMotion } from "./ui/interaction-motion";
import { UiIcon } from "./ui/primitives";

const days: Array<{ key: WeeklyDispatchDay; label: string; english: string }> = [
  { key: "monday", label: "星期一", english: "Monday" },
  { key: "tuesday", label: "星期二", english: "Tuesday" },
  { key: "wednesday", label: "星期三", english: "Wednesday" },
  { key: "thursday", label: "星期四", english: "Thursday" },
  { key: "friday", label: "星期五", english: "Friday" },
  { key: "saturday", label: "星期六", english: "Saturday" },
  { key: "sunday", label: "星期日", english: "Sunday" },
];
const emptySchedule = (): WeeklyDispatchSchedule => ({
  monday: [],
  tuesday: [],
  wednesday: [],
  thursday: [],
  friday: [],
  saturday: [],
  sunday: [],
});

export function BoardWeeklyDispatch({
  storeId,
  businessDate,
  members,
  disabled,
  onSaved,
  onManageMembers,
  setupRequest = 0,
}: {
  storeId: string;
  businessDate: string;
  members: StoreMember[];
  disabled: boolean;
  onSaved: () => Promise<void>;
  onManageMembers?: (() => void) | undefined;
  setupRequest?: number;
}) {
  const [dialog, dialogRef, closeDialog] = useNativeDialog();
  const submitting = useRef(false);
  const generation = useRef(0);
  const [schedule, setSchedule] = useState<WeeklyDispatchSchedule>(emptySchedule);
  const [version, setVersion] = useState(0);
  const [boardVersion, setBoardVersion] = useState(0);
  const [fullOrder, setFullOrder] = useState<string[]>([]);
  const [initialFullOrder, setInitialFullOrder] = useState<string[]>([]);
  const [automaticOrder, setAutomaticOrder] = useState<string[] | null>(null);
  const [hasSavedOrder, setHasSavedOrder] = useState(false);
  const [restoreAutomatic, setRestoreAutomatic] = useState(false);
  const [rotationEnabled, setRotationEnabled] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const drag = useRef<{ id: string; initial: string[]; pointerId: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");
  const { locale, t } = useLanguage();
  const text = (zh: string, en: string) => (locale === "en-US" ? en : zh);
  const employees = members.filter(
    (member) => member.status === "ACTIVE" && member.isServiceProvider && !member.deletedAt,
  );
  const full = fullOrder.flatMap((id) =>
    employees.filter((member) => member.id === id && member.employmentType === "FULL_TIME"),
  );
  const ordered = rotationEnabled
    ? [...full, ...employees.filter((member) => member.employmentType !== "FULL_TIME")]
    : employees;
  const usingAutomatic =
    restoreAutomatic && automaticOrder?.every((id, index) => id === fullOrder[index]);
  const orderChanged = fullOrder.some((id, index) => id !== initialFullOrder[index]);
  const selectedWeekday = (new Date(`${businessDate}T00:00:00Z`).getUTCDay() + 6) % 7;
  const dateLabel = rotationEnabled
    ? text(`${businessDate} 全职顺序`, `Full-time order · ${businessDate}`)
    : businessDate;
  const orderMotion = useListMotion<HTMLTableSectionElement>(
    ordered.map((member) => member.id).join(" "),
    dragging === null,
  );

  async function open() {
    const requestGeneration = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const config = await apiRequest<WeeklyDispatchConfig>(
        `/stores/${storeId}/weekly-dispatch?businessDate=${businessDate}`,
      );
      if (requestGeneration !== generation.current) return;
      const activeIds = new Set(employees.map((member) => member.id));
      const cleaned = emptySchedule();
      for (const day of days)
        cleaned[day.key] = config.schedule[day.key].filter((id) => activeIds.has(id));
      const fullIds = employees
        .filter((member) => member.employmentType === "FULL_TIME")
        .map((member) => member.id);
      const reconcileOrder = (order: string[]) => [
        ...order.filter((id) => fullIds.includes(id)),
        ...fullIds.filter((id) => !order.includes(id)),
      ];
      const initial = reconcileOrder(config.savedFullTimeOrder ?? config.fullTimeOrder ?? []);
      setFullOrder(initial);
      setInitialFullOrder(initial);
      setAutomaticOrder(
        config.automaticFullTimeOrder ? reconcileOrder(config.automaticFullTimeOrder) : null,
      );
      setHasSavedOrder(config.savedFullTimeOrder != null);
      setRestoreAutomatic(false);
      setRotationEnabled(config.rotationEnabled);
      setNeedsSetup(config.rotationEnabled && config.fullTimeOrder === null && fullIds.length > 0);
      setReadOnly(config.orderReadOnly);
      setBoardVersion(config.boardVersion);
      setSchedule(cleaned);
      setVersion(config.version);
      dialog.current?.showModal();
    } catch (caught) {
      if (requestGeneration === generation.current) setError(errorMessage(caught));
    } finally {
      if (requestGeneration === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    generation.current++;
    dialog.current?.close();
    drag.current = null;
    setDragging(null);
    setBusy(false);
    return () => {
      generation.current++;
    };
  }, [storeId, businessDate]);
  useEffect(() => {
    if (setupRequest > 0) void open();
  }, [setupRequest]);

  function move(id: string, target: string) {
    if (readOnly || busy || disabled || id === target) return;
    setFullOrder((current) => {
      if (!current.includes(id) || !current.includes(target)) return current;
      const next = current.filter((value) => value !== id);
      next.splice(current.indexOf(target), 0, id);
      return next;
    });
  }
  function toggle(day: WeeklyDispatchDay, memberId: string) {
    setSchedule((current) => ({
      ...current,
      [day]: current[day].includes(memberId)
        ? current[day].filter((id) => id !== memberId)
        : [...current[day], memberId],
    }));
  }
  async function save() {
    if (submitting.current || busy || disabled) return;
    const requestGeneration = generation.current;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const datedOrder =
        rotationEnabled && !readOnly && (usingAutomatic || orderChanged || needsSetup)
          ? { businessDate, boardVersion, fullTimeOrder: usingAutomatic ? null : fullOrder }
          : {};
      await apiRequest(`/stores/${storeId}/weekly-dispatch`, {
        method: "PUT",
        idempotent: true,
        body: { version, schedule, ...datedOrder },
      });
      if (requestGeneration !== generation.current) return;
      closeDialog();
      await onSaved();
    } catch (caught) {
      if (requestGeneration === generation.current) setError(errorMessage(caught));
    } finally {
      submitting.current = false;
      if (requestGeneration === generation.current) setBusy(false);
    }
  }
  return (
    <>
      <div className="weekly-dispatch-actions">
        <button
          className="secondary-action weekly-dispatch-trigger"
          type="button"
          aria-haspopup="dialog"
          disabled={disabled || busy}
          onClick={() => void open()}
        >
          {text("每周排工", "Weekly schedule")}
        </button>
        {onManageMembers && (
          <button
            className="secondary-action weekly-dispatch-members"
            type="button"
            aria-haspopup="dialog"
            aria-label={t("成员管理")}
            title={t("成员管理")}
            disabled={disabled || busy}
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              onManageMembers();
            }}
          >
            <UiIcon name="settings" />
          </button>
        )}
      </div>
      {error && !dialog.current?.open && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <dialog
        ref={dialogRef}
        className="board-delivery-dialog weekly-dispatch-dialog"
        aria-labelledby="weekly-dispatch-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!busy) closeDialog();
        }}
      >
        <div className="modal-heading">
          <h2 id="weekly-dispatch-title">{text("每周排工", "Weekly schedule")}</h2>
        </div>
        <div className="weekly-dispatch-context">
          <span>{dateLabel}</span>
          {rotationEnabled && (
            <span className="status-chip" role="status">
              {readOnly
                ? text("顺序只读", "Order read-only")
                : needsSetup
                  ? text("待确认顺序", "Order needs confirmation")
                  : usingAutomatic
                    ? text("自动顺序预览", "Automatic order preview")
                    : hasSavedOrder
                      ? text("人工顺序", "Manual order")
                      : text("自动轮转", "Automatic rotation")}
            </span>
          )}
        </div>
        <div
          className="weekly-dispatch-table-wrap"
          role="region"
          aria-label={text("每周出勤", "Weekly attendance")}
          tabIndex={0}
        >
          <table className="weekly-dispatch-table">
            <thead>
              <tr>
                <th scope="col">{text("员工", "Employee")}</th>
                {rotationEnabled && <th scope="col">{text("全职／兼职", "Employment")}</th>}
                {days.map((day, index) => (
                  <th
                    scope="col"
                    key={day.key}
                    data-selected-weekday={index === selectedWeekday || undefined}
                  >
                    {text(day.label, day.english)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={orderMotion} data-motion-list>
              {ordered.map((member) => (
                <tr
                  key={member.id}
                  data-motion-item={member.id}
                  data-full-time-id={
                    rotationEnabled && member.employmentType === "FULL_TIME" ? member.id : undefined
                  }
                  className={dragging === member.id ? "weekly-dispatch-row--dragging" : undefined}
                  onPointerDown={(event) => {
                    if (
                      !rotationEnabled ||
                      member.employmentType !== "FULL_TIME" ||
                      readOnly ||
                      busy ||
                      disabled ||
                      !event.isPrimary ||
                      event.button !== 0 ||
                      (event.target as HTMLElement).closest("input, label")
                    )
                      return;
                    drag.current = {
                      id: member.id,
                      initial: fullOrder,
                      pointerId: event.pointerId,
                    };
                    setDragging(member.id);
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                  }}
                  onPointerMove={(event) => {
                    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
                    const target = document
                      .elementFromPoint(event.clientX, event.clientY)
                      ?.closest<HTMLElement>("tr[data-full-time-id]");
                    if (target && event.currentTarget.closest("tbody")?.contains(target))
                      move(drag.current.id, target.dataset.fullTimeId!);
                  }}
                  onPointerUp={() => {
                    drag.current = null;
                    setDragging(null);
                  }}
                  onPointerCancel={() => {
                    if (drag.current) setFullOrder(drag.current.initial);
                    drag.current = null;
                    setDragging(null);
                  }}
                >
                  <th scope="row">
                    {rotationEnabled && member.employmentType === "FULL_TIME" && !readOnly && (
                      <button
                        className="weekly-order-handle"
                        type="button"
                        disabled={busy || disabled}
                        aria-keyshortcuts="ArrowUp ArrowDown"
                        aria-label={text(
                          `调整 ${member.displayName} 的全职顺序`,
                          `Reorder ${member.displayName}`,
                        )}
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                          event.preventDefault();
                          const target =
                            fullOrder[
                              fullOrder.indexOf(member.id) + (event.key === "ArrowUp" ? -1 : 1)
                            ];
                          if (target) move(member.id, target);
                        }}
                      >
                        ↕
                      </button>
                    )}
                    {member.displayName}
                  </th>
                  {rotationEnabled && (
                    <td>
                      {member.employmentType === "FULL_TIME"
                        ? text("全职", "Full-time")
                        : member.employmentType === "PART_TIME"
                          ? text("兼职", "Part-time")
                          : text("未设置", "Not set")}
                    </td>
                  )}
                  {days.map((day) => (
                    <td key={day.key}>
                      <label aria-label={`${member.displayName} ${text(day.label, day.english)}`}>
                        <input
                          type="checkbox"
                          checked={schedule[day.key].includes(member.id)}
                          disabled={busy}
                          onChange={() => toggle(day.key, member.id)}
                        />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {employees.length === 0 && (
          <p className="empty-state">
            {text("目前没有在职的上班人员。", "No active service providers.")}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
            <br />
            <span>
              {text(
                "请取消后重新打开，核对最新设置再保存。",
                "Cancel and reopen to review the latest settings before saving.",
              )}
            </span>
          </p>
        )}
        {rotationEnabled && !readOnly && (needsSetup || usingAutomatic || orderChanged) && (
          <p className="field-help">
            {text("保存后，在看板点击生成顺序。", "After saving, generate the order on the board.")}
          </p>
        )}
        <footer className="modal-actions">
          {rotationEnabled && !readOnly && automaticOrder && (
            <button
              className="secondary-action"
              type="button"
              disabled={busy}
              onClick={() => {
                setFullOrder(automaticOrder);
                setRestoreAutomatic(true);
              }}
            >
              {text("恢复自动轮转", "Restore automatic rotation")}
            </button>
          )}
          <div className="weekly-dispatch-actions">
            <button
              className="secondary-action"
              type="button"
              disabled={busy}
              onClick={closeDialog}
            >
              {text("取消", "Cancel")}
            </button>
            <button
              className="primary-action"
              type="button"
              disabled={busy}
              onClick={() => void save()}
            >
              {busy ? text("正在保存…", "Saving…") : text("保存设置", "Save settings")}
            </button>
          </div>
        </footer>
      </dialog>
    </>
  );
}
