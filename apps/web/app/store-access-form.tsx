"use client";

import {
  dispatchRuleIdSchema,
  fullTimePartTimeDispatchRule,
  type DispatchRuleId,
} from "@massage-note/contracts";
import { useId, useState } from "react";
import { apiRequest, errorMessage } from "../lib/api";
import { dispatchRuleLabels } from "../lib/dispatch-rules";
import type { JoinStoreResponse, StoreSummary } from "../lib/types";
import { NumericInput } from "./numeric-input";

export type StoreAccessMode = "create" | "join";
export type StoreAccessTarget = Pick<StoreSummary, "id" | "name" | "storeCode">;

export function StoreAccessForm({
  mode,
  firstName,
  onGranted,
  onPending,
  onBusyChange,
}: {
  mode: StoreAccessMode;
  firstName: string;
  onGranted: (store: StoreAccessTarget) => void | Promise<void>;
  onPending: (store: StoreAccessTarget) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [storeCode, setStoreCode] = useState("");
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York",
  );
  const [commission, setCommission] = useState("50");
  const [dispatchRuleId, setDispatchRuleId] = useState<DispatchRuleId | "">("");
  const [ownerEmploymentType, setOwnerEmploymentType] = useState("");
  const [displayName, setDisplayName] = useState(firstName);
  const [resolvedStore, setResolvedStore] = useState<StoreAccessTarget | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requiresEmploymentType = dispatchRuleId === fullTimePartTimeDispatchRule;

  async function submit() {
    if (mode === "create") {
      const percent = Number(commission);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        throw new Error("全店默认提成必须在 0% 到 100% 之间");
      }
      const { store } = await apiRequest<{ store: StoreAccessTarget }>("/stores", {
        method: "POST",
        idempotent: true,
        body: {
          storeCode,
          name,
          timezone,
          businessCutoffLocal: "00:00",
          globalCommissionBps: Math.round(percent * 100),
          dispatchRuleId: dispatchRuleId || null,
          ownerEmploymentType: requiresEmploymentType ? ownerEmploymentType : undefined,
        },
      });
      await onGranted(store);
      return;
    }

    if (!resolvedStore) {
      setResolvedStore(await apiRequest<StoreAccessTarget>(`/stores/resolve-code/${storeCode}`));
      return;
    }
    const result = await apiRequest<JoinStoreResponse>(
      `/stores/${resolvedStore.id}/join-requests`,
      {
        method: "POST",
        body: { displayName },
      },
    );
    if (result.autoMatched) await onGranted(resolvedStore);
    else onPending(resolvedStore);
  }

  const creating = mode === "create";
  const codeField = (
    <label className="field-label">
      6 位店铺代码
      <input
        autoFocus={!creating}
        inputMode="numeric"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        disabled={busy}
        value={storeCode}
        aria-describedby={`${id}-code-help`}
        onChange={(event) => setStoreCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
      />
      <small id={`${id}-code-help`}>
        {creating
          ? "由你自己设置，今后员工使用这个代码申请加入"
          : "请输入该店店主或经理提供的代码。"}
      </small>
    </label>
  );

  return (
    <form
      className="store-access-form"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        onBusyChange(true);
        setError("");
        void submit()
          .catch((caught) => setError(errorMessage(caught)))
          .finally(() => {
            setBusy(false);
            onBusyChange(false);
          });
      }}
    >
      {creating ? (
        <div className="store-access-fields">
          <label className="field-label">
            店铺名称
            <input
              autoFocus
              required
              maxLength={100}
              disabled={busy}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {codeField}
          <label className="field-label">
            时区
            <input
              required
              disabled={busy}
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
            />
          </label>
          <label className="field-label">
            全店默认提成（%）
            <NumericInput
              inputMode="decimal"
              required
              disabled={busy}
              value={commission}
              onChange={(event) => setCommission(event.target.value)}
            />
          </label>
          <label className="field-label">
            排位规则
            <select
              name="dispatchRuleId"
              disabled={busy}
              value={dispatchRuleId}
              onChange={(event) => setDispatchRuleId(event.target.value as DispatchRuleId | "")}
            >
              <option value="">手动排工</option>
              {dispatchRuleIdSchema.options.map((rule) => (
                <option key={rule} value={rule}>
                  {dispatchRuleLabels[rule]}
                </option>
              ))}
            </select>
          </label>
          {requiresEmploymentType && (
            <label className="field-label">
              店主用工类型
              <select
                name="ownerEmploymentType"
                required
                disabled={busy}
                value={ownerEmploymentType}
                onChange={(event) => setOwnerEmploymentType(event.target.value)}
              >
                <option value="" disabled>
                  请选全职或兼职
                </option>
                <option value="FULL_TIME">全职</option>
                <option value="PART_TIME">兼职</option>
              </select>
            </label>
          )}
        </div>
      ) : resolvedStore ? (
        <>
          <div className="resolved-store">
            <strong translate="no">{resolvedStore.name}</strong>
            <span>
              店铺代码 <b translate="no">{resolvedStore.storeCode}</b>
            </span>
            <button
              className="table-action"
              type="button"
              disabled={busy}
              onClick={() => {
                setResolvedStore(null);
                setError("");
              }}
            >
              更换店铺代码
            </button>
          </div>
          <label className="field-label">
            店内显示名称
            <input
              autoFocus
              required
              maxLength={80}
              disabled={busy}
              value={displayName}
              aria-describedby={`${id}-name-help`}
              onChange={(event) => setDisplayName(event.target.value)}
            />
            <small id={`${id}-name-help`}>
              系统用账号资料中的「名」匹配已有员工档案。需要审批时，店主或经理会看到你填写的店内显示名称。
            </small>
          </label>
        </>
      ) : (
        codeField
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button className="primary-action" type="submit" disabled={busy} data-motion-busy={busy}>
        {creating
          ? busy
            ? "正在创建…"
            : "创建店铺"
          : busy
            ? "正在处理…"
            : resolvedStore
              ? "确认并提交加入申请"
              : "查找店铺"}
      </button>
    </form>
  );
}
