"use client";

import { useEffect, useRef, useState } from "react";
import {
  firstToLastDispatchRule,
  fullTimePartTimeDispatchRule,
  type DispatchRuleId,
} from "@massage-note/contracts";
import { apiRequest, errorMessage } from "../../lib/api";
import { browserStorage } from "../../lib/browser-storage";
import { appHref } from "../../lib/demo-mode";
import { dispatchRuleLabels } from "../../lib/dispatch-rules";
import type { MembershipSummary, StoreDetails, StoreMember } from "../../lib/types";
import { useDecision } from "../decision-dialog";
import { useLanguage } from "../language-provider";
import { NumericInput } from "../numeric-input";
import { UiIcon } from "../ui/primitives";
import {
  CashSettlementSettings,
  cashResetWeekdays,
  cashSettlementDraft,
} from "./cash-settlement-settings";
import { DispatchRuleHelp } from "./dispatch-rule-help";
import { PayrollPayoutSettings } from "./payroll-payout-settings";
import { DispatchSmsRule, MacMessagesDevice } from "./store-message-settings";
import { StoreSettingRule } from "./store-setting-rule";
import {
  draftChanged,
  storeSettingsDraft,
  storeSettingsGroups,
  storeSettingsPayload,
  type StoreSettingsDraft,
  type StoreSettingsGroup,
} from "./store-settings-draft";

const groups: StoreSettingsGroup[] = ["profile", "dispatch", "discounts", "payroll", "owner"];
const roleText = { OWNER: "店主", MANAGER: "经理", EMPLOYEE: "员工" } as const;

type RunAction = (action: () => Promise<void>) => Promise<void>;

type StoreEdits = {
  version: number;
  initial: StoreSettingsDraft;
  values: StoreSettingsDraft;
};

export function StorePanel({
  store,
  timezones,
  membership,
  members,
  busy,
  run,
  reload,
  reloadAll = reload,
  onDirtyChange,
  onSaved,
}: {
  store: StoreDetails;
  timezones: readonly string[];
  membership: MembershipSummary;
  members: StoreMember[];
  busy: boolean;
  run: RunAction;
  reload: (dispatchChanged?: boolean) => Promise<void>;
  reloadAll?: () => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: (store: StoreDetails) => void;
}) {
  const decision = useDecision();
  const { t } = useLanguage();
  const [group, setGroup] = useState<StoreSettingsGroup | null>(null);
  const [edits, setEdits] = useState<StoreEdits | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [refreshPending, setRefreshPending] = useState<{ dispatchChanged: boolean } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const selectedEntry = useRef<HTMLButtonElement | null>(null);
  const returning = useRef(false);
  const inFlight = useRef(false);
  const submission = useRef<{ payload: string; key: string } | null>(null);
  const canManage = membership.role !== "EMPLOYEE";
  const isOwner = membership.role === "OWNER";
  const activeGroup = group === "owner" && !isOwner ? null : group;
  const dirty = canManage && !!edits;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty]);
  useEffect(() => {
    if (activeGroup) heading.current?.focus();
    else if (returning.current) {
      returning.current = false;
      selectedEntry.current?.focus();
    }
  }, [activeGroup]);

  async function selectGroup(nextGroup: StoreSettingsGroup | null, trigger?: HTMLButtonElement) {
    if (nextGroup === activeGroup || busy || inFlight.current) return;
    if (dirty && !(await decision.confirm(t("有未保存的修改，确认放弃吗？")))) return;
    if (trigger) selectedEntry.current = trigger;
    returning.current = nextGroup === null;
    setEdits(null);
    setError("");
    setSaved(false);
    submission.current = null;
    setGroup(nextGroup);
  }

  function update(patch: Partial<StoreSettingsDraft>) {
    setEdits((current) => {
      const initial = current?.initial ?? storeSettingsDraft(store);
      const values = { ...(current?.values ?? initial), ...patch };
      return draftChanged(initial, values)
        ? { initial, values, version: current?.version ?? store.version }
        : null;
    });
    setSaved(false);
    setError("");
  }

  async function refreshSettings(dispatchChanged: boolean) {
    const refreshMembers = dispatchChanged || refreshPending?.dispatchChanged === true;
    try {
      await reload(refreshMembers);
      setRefreshPending(null);
    } catch {
      setRefreshPending({ dispatchChanged: refreshMembers });
    }
  }

  async function saveGroup() {
    if (
      !activeGroup ||
      activeGroup === "owner" ||
      !edits ||
      fieldsDisabled ||
      dispatchRuleMissing ||
      inFlight.current
    )
      return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await run(async () => {
        try {
          const body = storeSettingsPayload(
            activeGroup,
            edits.version,
            edits.initial,
            edits.values,
          );
          const payload = JSON.stringify(body);
          if (submission.current?.payload !== payload)
            submission.current = { payload, key: crypto.randomUUID() };
          const updated = await apiRequest<Partial<StoreDetails>>(`/stores/${store.id}`, {
            method: "PATCH",
            headers: { "Idempotency-Key": submission.current.key },
            idempotent: true,
            body,
          });
          if (updated?.id === store.id && updated.version !== undefined) {
            onSaved?.({
              ...store,
              ...updated,
              ...(updated.dispatchSms === undefined &&
                body.dispatchSms !== undefined && {
                  dispatchSms: body.dispatchSms,
                }),
            });
          }
          setEdits(null);
          setSaved(true);
          submission.current = null;
          const dispatchChanged =
            (body.automaticDispatchEnabled !== undefined &&
              body.automaticDispatchEnabled !== edits.initial.automaticDispatchEnabled) ||
            (body.dispatchRuleId !== undefined &&
              body.dispatchRuleId !== (edits.initial.dispatchRuleId || null));
          await refreshSettings(dispatchChanged);
        } catch (caught) {
          setError(errorMessage(caught));
          if ((caught as { code?: string })?.code === "STORE_VERSION_CONFLICT") {
            await refreshSettings(false);
          }
        }
      });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const values = (canManage ? edits?.values : undefined) ?? storeSettingsDraft(store);
  const {
    name,
    timezone,
    closingDefaultLocale,
    commission,
    cashSettings,
    payoutSettings,
    automaticDispatchEnabled,
    excludeHighlightedFromDispatch,
    dispatchRuleId,
    sms,
    autoDiscountEnabled,
    autoDiscountThreshold,
    autoDiscountAmount,
    giftCardDiscountEnabled,
    giftCardDiscountThreshold,
    giftCardDiscountPercent,
  } = values;
  const availableDispatchRules = store.availableDispatchRules ?? [];
  const canUseDispatch = availableDispatchRules.length > 0;
  const dispatchRuleMissing =
    activeGroup === "dispatch" && automaticDispatchEnabled && !dispatchRuleId;
  const savedSmsEnabled = store.dispatchSms?.enabled ?? false;
  const fieldsDisabled = !canManage || busy || saving;
  const initialTimezone = edits?.initial.timezone ?? store.timezone;
  const timezoneOptions = timezones.includes(initialTimezone)
    ? timezones
    : [initialTimezone, ...timezones];
  const cash = cashSettlementDraft(store);
  const cashSummary = cash.enabled
    ? cash.cycle === "MONTHLY"
      ? t(`每月 ${cash.monthDay} 日重置`)
      : t(`每${cashResetWeekdays[cash.weekday - 1]}重置`)
    : t("钱箱结算未开启");
  const enabledDiscounts = [
    store.mondayThursdayAutoDiscountEnabled && t("周一至周四自动折扣"),
    store.giftCardAutoDiscountEnabled && t("礼物卡自动折扣"),
  ].filter(Boolean);
  const summaries: Record<StoreSettingsGroup, string> = {
    profile: store.timezone,
    dispatch:
      store.automaticDispatchEnabled && store.dispatchRuleId
        ? t(dispatchRuleLabels[store.dispatchRuleId])
        : t("每日开门排位未开启"),
    discounts: enabledDiscounts.join(" · ") || t("自动优惠未开启"),
    payroll: cashSummary,
    owner: t("转移店主或删除店铺"),
  };

  return (
    <section
      className={`manage-section store-settings-layout${activeGroup ? " has-selection" : ""}`}
    >
      {refreshPending && (
        <div className="store-settings-refresh" role="status">
          <span>{t("暂时无法刷新店铺设置")}</span>
          <button
            type="button"
            className="store-settings-back"
            disabled={busy}
            onClick={() => void run(() => refreshSettings(refreshPending.dispatchChanged))}
          >
            {t("重试")}
          </button>
        </div>
      )}
      <nav className="manage-card store-settings-directory" aria-label={t("店铺设置分类")}>
        {groups
          .filter((item) => item !== "owner" || isOwner)
          .map((item) => (
            <button
              type="button"
              key={item}
              className="store-settings-entry"
              aria-current={activeGroup === item ? "page" : undefined}
              disabled={busy}
              onClick={(event) => void selectGroup(item, event.currentTarget)}
            >
              <span>
                <strong>{t(storeSettingsGroups[item])}</strong>
                <small translate="no">{summaries[item]}</small>
              </span>
              <UiIcon name="arrow" />
            </button>
          ))}
      </nav>
      {activeGroup && (
        <section className="store-settings-detail" aria-labelledby="store-settings-detail-title">
          <button
            type="button"
            className="store-settings-back"
            disabled={busy}
            onClick={() => void selectGroup(null)}
          >
            <UiIcon name="arrow" />
            {t("返回设置")}
          </button>
          <h2 id="store-settings-detail-title" tabIndex={-1} ref={heading}>
            {t(storeSettingsGroups[activeGroup])}
          </h2>
          {activeGroup === "owner" ? (
            <OwnerSettings
              key={membership.id}
              store={store}
              membership={membership}
              members={members}
              busy={busy}
              run={run}
              reloadAll={reloadAll}
            />
          ) : (
            <>
              <form
                className="manage-card store-settings-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveGroup();
                }}
              >
                {activeGroup === "profile" && (
                  <section className="store-settings-group">
                    <div className="manage-form-grid">
                      <label>
                        店铺名称
                        <input
                          disabled={fieldsDisabled}
                          required
                          value={name}
                          onChange={(event) => update({ name: event.target.value })}
                        />
                      </label>
                      <label>
                        店铺代码
                        <input disabled value={store.storeCode} />
                      </label>
                      <label>
                        时区
                        <select
                          name="timezone"
                          translate="no"
                          disabled={fieldsDisabled}
                          required
                          value={timezone}
                          onChange={(event) => update({ timezone: event.target.value })}
                        >
                          {timezoneOptions.map((zone) => (
                            <option key={zone} value={zone}>
                              {zone}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        个人日结默认语言
                        <select
                          disabled={fieldsDisabled}
                          value={closingDefaultLocale}
                          onChange={(event) =>
                            update({
                              closingDefaultLocale: event.target.value as "zh_CN" | "en_US",
                            })
                          }
                        >
                          <option value="zh_CN">中文</option>
                          <option value="en_US">English</option>
                        </select>
                      </label>
                      <label>
                        当前店主
                        <input disabled value={store.ownerMembership?.displayName ?? "—"} />
                      </label>
                    </div>
                  </section>
                )}
                {activeGroup === "dispatch" && (
                  <section className="store-settings-group">
                    <StoreSettingRule
                      title="每日开门排位"
                      description={
                        canUseDispatch
                          ? "为每日看板自动排列员工顺序。"
                          : "当前店铺暂无可用的自动排位规则，可在看板手动调整顺序。"
                      }
                      enabled={automaticDispatchEnabled}
                      disabled={fieldsDisabled || !canUseDispatch}
                      onChange={(enabled) => {
                        update({
                          automaticDispatchEnabled: enabled,
                          ...(!enabled && sms.enabled && { sms: { ...sms, enabled: false } }),
                        });
                      }}
                    >
                      {automaticDispatchEnabled && canUseDispatch && (
                        <>
                          <div className="manage-form-grid store-setting-fields">
                            <div className="dispatch-rule-field">
                              <label>
                                排位规则
                                <select
                                  name="dispatchRuleId"
                                  disabled={fieldsDisabled}
                                  required
                                  value={dispatchRuleId}
                                  aria-describedby={
                                    dispatchRuleId ? "dispatch-rule-help" : undefined
                                  }
                                  onChange={(event) =>
                                    update({
                                      dispatchRuleId: event.target.value as DispatchRuleId | "",
                                    })
                                  }
                                >
                                  <option value="" disabled>
                                    请选择排位规则
                                  </option>
                                  {availableDispatchRules.map((rule) => (
                                    <option key={rule} value={rule}>
                                      {dispatchRuleLabels[rule]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <DispatchRuleHelp
                                rules={dispatchRuleId ? [dispatchRuleId] : availableDispatchRules}
                              />
                            </div>
                          </div>
                          {dispatchRuleId === firstToLastDispatchRule && (
                            <p id="dispatch-rule-help" className="field-help">
                              以前一有排工日的可见顺序轮转，首位移到队尾。上次缺席者按各自最近的出勤名次追加，同名次时较早出勤者在前，无历史者排最后。
                            </p>
                          )}
                          {dispatchRuleId === fullTimePartTimeDispatchRule && (
                            <p id="dispatch-rule-help" className="field-help">
                              兼职先占位，全职按内部队列填空。请先在成员管理中为所有参与记工的在职人员设置全职或兼职。
                            </p>
                          )}
                        </>
                      )}
                    </StoreSettingRule>
                    {canManage && automaticDispatchEnabled && (
                      <DispatchSmsRule
                        storeId={store.id}
                        timezone={timezone}
                        value={sms}
                        disabled={fieldsDisabled}
                        savedEnabled={savedSmsEnabled}
                        onChange={(next) => update({ sms: next })}
                      />
                    )}
                    <StoreSettingRule
                      title="高亮记工默认不算排工"
                      description="新增高亮记工或将记工标为高亮时，自动勾选「不算排工」。可在记工详情中取消。"
                      enabled={excludeHighlightedFromDispatch}
                      disabled={fieldsDisabled}
                      onChange={(value) => update({ excludeHighlightedFromDispatch: value })}
                    />
                  </section>
                )}
                {activeGroup === "discounts" && (
                  <section className="store-settings-group">
                    <StoreSettingRule
                      title="周一至周四自动折扣"
                      description="按记工所属营业日判断；非高亮记工达到折前大费门槛后自动添加。"
                      enabled={autoDiscountEnabled}
                      disabled={fieldsDisabled}
                      onChange={(value) => update({ autoDiscountEnabled: value })}
                    >
                      <div className="manage-form-grid store-setting-fields">
                        <label>
                          大费满多少（美元）
                          <NumericInput
                            disabled={fieldsDisabled || !autoDiscountEnabled}
                            required={autoDiscountEnabled}
                            inputMode="decimal"
                            placeholder="例如 100"
                            value={autoDiscountThreshold}
                            onChange={(event) =>
                              update({ autoDiscountThreshold: event.target.value })
                            }
                          />
                        </label>
                        <label>
                          自动折扣额度（美元）
                          <NumericInput
                            disabled={fieldsDisabled || !autoDiscountEnabled}
                            required={autoDiscountEnabled}
                            inputMode="decimal"
                            placeholder="例如 10"
                            value={autoDiscountAmount}
                            onChange={(event) => update({ autoDiscountAmount: event.target.value })}
                          />
                        </label>
                      </div>
                      <p className="field-help">
                        自动折扣和普通折扣一起计入折扣总额，由店铺承担；员工大费工资仍按折扣前的项目和加项金额计算。
                      </p>
                    </StoreSettingRule>
                    <StoreSettingRule
                      title="礼物卡自动折扣"
                      description="卖卡达到面值门槛后，自动按比例计算折扣和客人应付金额。"
                      enabled={giftCardDiscountEnabled}
                      disabled={fieldsDisabled}
                      onChange={(value) => update({ giftCardDiscountEnabled: value })}
                    >
                      <div className="manage-form-grid store-setting-fields">
                        <label>
                          礼物卡满多少（美元）
                          <NumericInput
                            disabled={fieldsDisabled || !giftCardDiscountEnabled}
                            required={giftCardDiscountEnabled}
                            inputMode="decimal"
                            placeholder="例如 100"
                            value={giftCardDiscountThreshold}
                            onChange={(event) =>
                              update({ giftCardDiscountThreshold: event.target.value })
                            }
                          />
                        </label>
                        <label>
                          自动折扣（%）
                          <NumericInput
                            disabled={fieldsDisabled || !giftCardDiscountEnabled}
                            required={giftCardDiscountEnabled}
                            inputMode="decimal"
                            placeholder="例如 5"
                            value={giftCardDiscountPercent}
                            onChange={(event) =>
                              update({ giftCardDiscountPercent: event.target.value })
                            }
                          />
                        </label>
                      </div>
                      <p className="field-help">历史记录保留售出时的折扣规则。</p>
                    </StoreSettingRule>
                  </section>
                )}
                {activeGroup === "payroll" && (
                  <section className="store-settings-group">
                    <div className="manage-form-grid">
                      <label>
                        全店默认提成（%）
                        <NumericInput
                          disabled={fieldsDisabled}
                          inputMode="decimal"
                          required
                          value={commission}
                          onChange={(event) => update({ commission: event.target.value })}
                        />
                      </label>
                    </div>
                    <details className="support-details">
                      <summary>提成优先级</summary>
                      <p>员工项目专属比例 → 员工默认比例 → 项目默认比例 → 全店默认比例。</p>
                      <p>保存员工提成后会重算未日结的当前营业日。已日结和历史记工保留原快照。</p>
                    </details>
                    <PayrollPayoutSettings
                      value={payoutSettings}
                      onChange={(value) => update({ payoutSettings: value })}
                      disabled={fieldsDisabled}
                      savedRules={store.payrollPayoutSettings}
                    />
                    <CashSettlementSettings
                      value={cashSettings}
                      onChange={(value) => update({ cashSettings: value })}
                      disabled={fieldsDisabled}
                    />
                  </section>
                )}

                {canManage && (
                  <div className="store-settings-actions">
                    {error && (
                      <p className="form-error" role="alert">
                        {error}
                      </p>
                    )}
                    {saved && (
                      <p className="success-banner" role="status">
                        ✓ 店铺设置已保存
                      </p>
                    )}
                    {dirty && !error && (
                      <p className="field-help" role="status">
                        有未保存的修改
                      </p>
                    )}
                    <button
                      className="primary-action"
                      disabled={fieldsDisabled || !dirty || dispatchRuleMissing}
                      type="submit"
                    >
                      {saving ? "正在保存…" : "保存本组设置"}
                    </button>
                  </div>
                )}
              </form>
              {activeGroup === "dispatch" && canManage && (
                <MacMessagesDevice
                  storeId={store.id}
                  timezone={store.timezone}
                  busy={busy}
                  run={run}
                />
              )}
            </>
          )}
        </section>
      )}
    </section>
  );
}

function OwnerSettings({
  store,
  membership,
  members,
  busy,
  run,
  reloadAll,
}: {
  store: StoreDetails;
  membership: MembershipSummary;
  members: StoreMember[];
  busy: boolean;
  run: RunAction;
  reloadAll: () => Promise<void>;
}) {
  const decision = useDecision();
  const [nextOwner, setNextOwner] = useState("");

  async function transferOwnership() {
    if (
      !(await decision.confirm("确认把店主身份转移给所选成员吗？", {
        action: "转移店主身份",
        danger: true,
      }))
    )
      return;
    await run(async () => {
      await apiRequest(`/stores/${store.id}/owner-transfer`, {
        method: "POST",
        idempotent: true,
        body: { version: store.version, newOwnerMembershipId: nextOwner },
      });
      // The transfer changes this viewer's role, which decides what the page may read.
      await reloadAll();
    });
  }

  async function deleteStore() {
    const answer = await decision.prompt(`请输入店铺名称“${store.name}”确认删除`, {
      action: "删除店铺",
      exact: store.name,
      danger: true,
    });
    if (answer !== store.name) return;
    const reason = await decision.prompt("请填写删除店铺原因", {
      action: "删除店铺",
      required: true,
      danger: true,
    });
    if (!reason?.trim()) return;
    await run(async () => {
      await apiRequest(`/stores/${store.id}`, {
        method: "DELETE",
        idempotent: true,
        body: { version: store.version, reason: reason.trim() },
      });
      browserStorage.removeItem("massage_note_store_id");
      window.location.replace(appHref("/"));
    });
  }

  return (
    <section className="manage-card store-settings-group danger-zone">
      <div className="manage-heading">
        <h3>店主转移与删除店铺</h3>
      </div>
      <p className="field-help">
        转移后你会变为经理，新店主获得全部店主权限。删除店铺会让所有成员立即无法进入，但历史数据不会物理删除。
      </p>
      <div className="inline-controls owner-controls">
        <div className="owner-transfer-controls">
          <select
            aria-label="选择新店主"
            value={nextOwner}
            onChange={(event) => setNextOwner(event.target.value)}
          >
            <option value="">选择新店主</option>
            {members
              .filter(
                (item) =>
                  item.id !== membership.id && item.status === "ACTIVE" && Boolean(item.user),
              )
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.displayName}（{roleText[item.role]}）
                </option>
              ))}
          </select>
          <button
            className="secondary-action"
            type="button"
            disabled={busy || !nextOwner}
            onClick={() => void transferOwnership()}
          >
            转移店主身份
          </button>
        </div>
        <button
          className="danger-button"
          type="button"
          disabled={busy}
          onClick={() => void deleteStore()}
        >
          删除店铺
        </button>
      </div>
    </section>
  );
}
