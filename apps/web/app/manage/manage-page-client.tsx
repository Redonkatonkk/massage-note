"use client";

import {
  firstToLastDispatchRule,
  fullTimePartTimeDispatchRule,
  type DispatchRuleId,
  type DispatchSmsSettings,
} from "@massage-note/contracts";
import {
  DispatchSmsRule,
  dispatchSmsDraft,
  dispatchSmsPayload,
  MacMessagesDevice,
} from "./store-message-settings";
import { StoreSettingRule } from "./store-setting-rule";
import { DispatchRuleHelp } from "./dispatch-rule-help";
import { NumericInput } from "../numeric-input";

import {
  CashSettlementSettings,
  cashSettlementDraft,
  cashSettlementPayload,
} from "./cash-settlement-settings";
import {
  PayrollPayoutSettings,
  payrollPayoutDraft,
  payrollPayoutPayload,
} from "./payroll-payout-settings";

import { useDecision } from "../decision-dialog";

import { appHref } from "../../lib/demo-mode";

import { useAutoDismissState } from "../use-auto-dismiss-state";

import { browserStorage } from "../../lib/browser-storage";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { apiRequest, errorMessage } from "../../lib/api";
import { dispatchRuleLabels } from "../../lib/dispatch-rules";
import { cents as parseMoney, formatMoneyInput, formatUsd } from "../../lib/money";
import type {
  AddonItem,
  AuditLogItem,
  AuditLogPage,
  CatalogResponse,
  DiscountItem,
  JoinRequest,
  MeResponse,
  MembershipSummary,
  ServiceItem,
  StoreDetails,
  StoreMember,
  WorkBotSettings,
} from "../../lib/types";
import { useStoreRealtime } from "../../lib/realtime";
import { createManageLoader } from "./manage-loader";
import { showWorkBot } from "../../lib/work-bot-visibility";
import { Workspace } from "../app-nav";
import { useLanguage } from "../language-provider";
import { WorkBotPanel } from "./work-bot-panel";
import { RecoveryTab } from "./recovery-panel";
import { DataOperationsPanel } from "./data-operations-panel";
import { AuditDetails } from "./audit-details";
import { useSelectionIndicator } from "../ui/interaction-motion";
import { UiIcon } from "../ui/primitives";
import { MembersPanel } from "./members-panel";
import { manageNavigationTabs, resolveManageTab, type ManageTab } from "../../lib/app-navigation";
import { useNavigationTab } from "../use-navigation-tab";
import {
  newPriceOption,
  priceOptionsPayload,
  PriceOptionSummary,
  savedPriceOption,
  ServicePriceOptions,
} from "./service-price-options";

type CatalogKind = "SERVICE" | "ADDON" | "DISCOUNT";
type CatalogItem = ServiceItem | AddonItem | DiscountItem;

const roleText = { OWNER: "店主", MANAGER: "经理", EMPLOYEE: "员工" } as const;

const actionText: Record<string, string> = {
  "store.created": "创建店铺",
  "audit.undone": "撤销操作",
  "store.data_imported": "导入店铺数据",
  "dispatch_sms.settings_updated": "修改排工短信设置",
  "store.settings_updated": "修改店铺设置",
  "store.owner_transferred": "转移店主",
  "store.deleted": "删除店铺",
  "membership.join_requested": "申请加入店铺",
  "membership.join_approved": "批准加入申请",
  "membership.join_approved_and_restored": "批准并恢复成员",
  "membership.join_rejected": "拒绝加入申请",
  "membership.created_unclaimed": "创建待注册员工",
  "membership.account_claimed": "员工账号自动关联",
  "membership.updated": "修改成员",
  "membership.deactivated": "成员离职或停用",
  "membership.restored": "恢复成员",
  "catalog.initialized": "初始化项目",
  "catalog.item_created": "新增项目",
  "catalog.item_updated": "修改项目",
  "catalog.item_deleted": "删除项目",
  "catalog.item_restored": "恢复项目",
  "catalog.items_reordered": "调整项目顺序",
  "commission.employee_default_changed": "修改员工默认提成",
  "commission.employee_item_changed": "修改员工项目提成",
  "shift.clocked_in": "上班打卡",
  "shift.clocked_out": "下班打卡",
  "shift.stale_auto_closed": "自动结束旧班次",
  "board.row_added": "加入今日表格",
  "board.row_updated": "修改今日表格员工行",
  "board.row_hidden": "隐藏员工出勤行",
  "board.row_shown": "恢复员工出勤行",
  "board.rows_reordered": "调整员工顺序",
  "board.rows_ranked": "生成今日员工顺序",
  "work_record.created": "新增记工",
  "work_record.created_with_custom_service": "新增自定义项目记工",
  "work_record.updated": "修改记工",
  "work_record.commission_refreshed": "按最新提成重算当日记工",
  "work_record.payment_confirmed": "确认付款",
  "work_record.payment_pending": "改为待结账",
  "work_record.deleted": "删除记工",
  "work_record.restored": "恢复记工",
  "gift_card.sale_created": "新增礼物卡销售",
  "gift_card.sale_updated": "修改礼物卡销售",
  "gift_card.sale_deleted": "删除礼物卡销售",
  "gift_card.sale_restored": "恢复礼物卡销售",
  "cash_settlement.settled": "结清现金",
  "cash_settlement.settled_via_all": "一键结清现金",
  "cash_settlement.reopened": "取消现金结清",
  "cash_settlement.reopened_automatically": "修改记工后自动取消现金结清",
  "business_day.closed": "日结",
  "business_day.force_closed": "强制日结",
  "business_day.closing_cancelled": "取消日结",
  "employee_closing.delivery_queued": "排队发送员工小结",
  "employee_closing.delivery_sent": "已发送员工小结",
  "employee_closing.delivery_cancelled": "已取消员工小结发送",
  "employee_closing.delivery_rejected": "员工小结发送任务无效",
  "closing_delivery.agent_credential_rotated": "更新 Mac 信息代理令牌",
  "closing_delivery.agent_credential_revoked": "撤销 Mac 信息代理令牌",
  "expense.created": "新增店铺支出",
  "expense.updated": "修改店铺支出",
  "expense.rule_changed": "变更支出周期规则",
  "expense.stopped": "停止周期支出",
  "expense.period_recorded": "填写实际支出账单",
  "expense.period_cleared": "撤销支出账单覆盖",
  "expense.deleted": "删除店铺支出",
  "expense.restored": "恢复店铺支出",
  "payroll_settlement.payment_recorded": "登记工资付款",
  "payroll_settlement.created": "新增工资结算",
  "payroll_settlement.updated": "修改工资结算",
  "payroll_settlement.deleted": "删除工资结算",
  "payroll_settlement.restored": "恢复工资结算",
  "ai.preview_consumed": "确认并执行 AI 预览",
  "work_bot.group_bound": "绑定记工群",
  "work_bot.group_unbound": "解除记工群",
  "work_bot.member_bound": "绑定群成员",
  "work_bot.member_unbound": "解除群成员",
  "work_bot.alias_created": "新增记工黑话",
  "work_bot.alias_updated": "修改记工黑话",
  "work_bot.alias_deleted": "删除记工黑话",
  "work_bot.work_started": "机器人上工",
  "work_bot.work_finished": "机器人下工",
};

const entityText: Record<string, string> = {
  audit_operation: "操作记录",
  store: "店铺",
  store_membership: "店铺成员",
  store_join_request: "加入申请",
  service_item: "主要项目",
  addon_item: "额外项目",
  discount_item: "折扣项目",
  employee_commission_rule: "员工提成规则",
  shift: "上下班记录",
  daily_board: "营业日表格",
  daily_employee_row: "员工表格行",
  work_record: "记工记录",
  gift_card_sale: "礼物卡销售",
  daily_cash_settlement: "现金结算",
  business_day_closing: "日结记录",
  employee_closing_delivery: "员工小结发送",
  closing_delivery_agent: "Mac 信息代理",
  expense_item: "店铺支出",
  payroll_settlement: "工资结算",
  ai_change_preview: "AI 变更预览",
  work_bot_group_binding: "记工群绑定",
  work_bot_member_binding: "记工员工绑定",
  work_bot_alias: "记工黑话",
};

function money(cents: number) {
  return formatUsd(cents);
}

function parsePercent(value: string, label: string, nullable = false) {
  if (nullable && !value.trim()) return null;
  if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim())) throw new Error(`${label}格式不正确`);
  const number = Number(value);
  if (number < 0 || number > 100) throw new Error(`${label}必须在 0% 到 100% 之间`);
  return Math.round(number * 100);
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value),
  );
}

export function ManagePageClient({ timezones }: { timezones: readonly string[] }) {
  const decision = useDecision();
  const { t } = useLanguage();
  const [memberDirty, setMemberDirty] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [membership, setMembership] = useState<MembershipSummary | null>(null);
  const [store, setStore] = useState<StoreDetails | null>(null);
  const [members, setMembers] = useState<StoreMember[]>([]);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [workBot, setWorkBot] = useState<WorkBotSettings | null>(null);
  const [tab, setTab] = useState<ManageTab>("store");
  const tabIndicator = useSelectionIndicator<HTMLElement>(tab);
  const selectTab = useNavigationTab(membership?.role, resolveManageTab, setTab);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");

  const canManage = membership?.role !== "EMPLOYEE";

  const [loader] = useState(() =>
    createManageLoader({
      setMe,
      setMembership,
      setStore,
      setCatalog,
      setMembers,
      setRequests,
      setWorkBot,
    }),
  );

  useEffect(() => {
    void loader
      .loadAll()
      .catch((caught) => {
        if ((caught as { status?: number }).status === 401)
          window.location.replace(appHref("/login"));
        else setError(errorMessage(caught));
      })
      .finally(() => setLoading(false));
  }, [loader]);
  // The page reads everything above; the server's opening resync frame is the single catch-up read.
  const realtimeState = useStoreRealtime(
    membership?.store.id,
    (change) => loader.refreshChange(change),
    { initialRead: false },
  );

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  // After a save only what it can change is read again; the realtime echo still brings in every other change.
  // Store settings change the store, and the dispatch rule also changes what the member list requires.
  const reloadStore = (dispatchChanged?: boolean) =>
    loader.refresh(dispatchChanged ? ["store", "members"] : ["store"]);
  // Member edits can rename the owner shown with the store, approve requests and change the viewer's own role.
  const reloadMembers = () => loader.refresh(["me", "store", "members", "joinRequests"]);
  const reloadCatalog = () => loader.refresh(["catalog"]);
  const reloadWorkBot = () => loader.refresh(["workBot"]);

  if (loading || !me || !membership || !store || !catalog) {
    if (!loading)
      return (
        <main className="center-page">
          <section className="error-card">
            <h1>暂时无法读取管理设置</h1>
            {error && <p role="alert">{error}</p>}
            <button
              className="primary-action"
              type="button"
              onClick={() => window.location.reload()}
            >
              重新加载
            </button>
          </section>
        </main>
      );
    return (
      <main className="center-page">
        <div className="loading-card">
          <span className="spinner" />
          <strong>正在加载管理设置…</strong>
        </div>
      </main>
    );
  }

  const tabs = manageNavigationTabs(membership.role);
  async function changeTab(value: string) {
    if (value === tab) return;
    if (memberDirty && !(await decision.confirm(t("有未保存的修改，确认放弃吗？")))) return;
    setMemberDirty(false);
    selectTab(value);
  }

  return (
    <Workspace
      className="app-shell manage-shell"
      navigation={{
        active: "manage",
        storeId: store.id,
        role: membership.role,
        activeTab: tab,
        onTabChange: changeTab,
      }}
    >
      <header className="topbar">
        <div>
          <p className="eyebrow">{store.name}</p>
          <h1>{tabs.find(([value]) => value === tab)?.[1]}</h1>
          <p className="business-date">
            <span className={`sync-status ${realtimeState === "网络已断开" ? "offline" : ""}`}>
              {realtimeState}
            </span>
          </p>
        </div>
        <div className="topbar-actions">
          <a className="store-switcher header-link" href={appHref("/help")}>
            使用帮助
          </a>
          <a className="store-switcher header-link" href={appHref("/")}>
            返回今日记工
          </a>
        </div>
      </header>
      <nav ref={tabIndicator} className="section-tabs" aria-label="管理页面">
        {tabs.map(([value, label]) => (
          <button
            type="button"
            key={value}
            className={tab === value ? "active" : ""}
            aria-pressed={tab === value}
            onClick={() => changeTab(value)}
          >
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {tab === "store" && (
        <StorePanel
          key={store.id}
          store={store}
          timezones={timezones}
          membership={membership}
          members={members}
          busy={busy}
          run={run}
          reload={reloadStore}
          reloadAll={loader.loadAll}
        />
      )}
      {tab === "members" && canManage && (
        <MembersPanel
          key={store.id}
          storeId={store.id}
          dailyRankingEnabled={
            store.automaticDispatchEnabled && store.dispatchRuleId === fullTimePartTimeDispatchRule
          }
          members={members}
          requests={requests}
          catalog={catalog}
          busy={busy}
          run={run}
          reload={reloadMembers}
          onDirtyChange={setMemberDirty}
        />
      )}
      {tab === "catalog" && (
        <CatalogPanel
          key={store.id}
          storeId={store.id}
          canManage={canManage}
          catalog={catalog}
          busy={busy}
          run={run}
          reload={reloadCatalog}
        />
      )}
      {showWorkBot && tab === "work-bot" && canManage && workBot && (
        <WorkBotPanel
          key={store.id}
          storeId={store.id}
          catalog={catalog}
          settings={workBot}
          busy={busy}
          run={run}
          reload={reloadWorkBot}
        />
      )}
      {tab === "recovery" && canManage && (
        <RecoveryTab key={store.id} storeId={store.id} busy={busy} run={run} />
      )}
      {tab === "audit" && canManage && (
        <div className="manage-section" data-motion-content>
          {membership.role === "OWNER" && (
            <DataOperationsPanel
              key={store.id}
              storeId={store.id}
              memberIds={members.map((member) => member.id)}
              onImported={() => window.location.reload()}
            />
          )}
          <AuditPanel key={store.id} storeId={store.id} members={members} />
        </div>
      )}
    </Workspace>
  );
}

export function StorePanel({
  store,
  timezones,
  membership,
  members,
  busy,
  run,
  reload,
  reloadAll = reload,
}: {
  store: StoreDetails;
  timezones: readonly string[];
  membership: MembershipSummary;
  members: StoreMember[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: (dispatchChanged?: boolean) => Promise<void>;
  reloadAll?: () => Promise<void>;
}) {
  const decision = useDecision();
  const [name, setName] = useState(store.name);
  const [timezone, setTimezone] = useState(store.timezone);
  const [timezoneOptions] = useState(() =>
    timezones.includes(store.timezone) ? timezones : [store.timezone, ...timezones],
  );
  const [commission, setCommission] = useState((store.globalCommissionBps / 100).toString());
  const [autoDiscountEnabled, setAutoDiscountEnabled] = useState(
    store.mondayThursdayAutoDiscountEnabled,
  );
  const [autoDiscountThreshold, setAutoDiscountThreshold] = useState(
    formatMoneyInput(store.mondayThursdayAutoDiscountThresholdCents),
  );
  const [autoDiscountAmount, setAutoDiscountAmount] = useState(
    formatMoneyInput(store.mondayThursdayAutoDiscountAmountCents),
  );
  const [giftCardDiscountEnabled, setGiftCardDiscountEnabled] = useState(
    store.giftCardAutoDiscountEnabled,
  );
  const [giftCardDiscountThreshold, setGiftCardDiscountThreshold] = useState(
    formatMoneyInput(store.giftCardAutoDiscountThresholdCents),
  );
  const [giftCardDiscountPercent, setGiftCardDiscountPercent] = useState(
    (store.giftCardAutoDiscountBps / 100).toString(),
  );
  const [cashSettings, setCashSettings] = useState(() => cashSettlementDraft(store));
  const [payoutSettings, setPayoutSettings] = useState(() =>
    payrollPayoutDraft(store.payrollPayoutSettings),
  );
  const [closingDefaultLocale, setClosingDefaultLocale] = useState(store.closingDefaultLocale);
  const [automaticDispatchEnabled, setAutomaticDispatchEnabled] = useState(
    store.automaticDispatchEnabled,
  );
  const [excludeHighlightedFromDispatch, setExcludeHighlightedFromDispatch] = useState(
    store.excludeHighlightedFromDispatch ?? false,
  );
  const [smsDraft, setSmsDraft] = useState<DispatchSmsSettings | null>(null);
  const savedSms = dispatchSmsDraft(store.dispatchSms);
  const sms = smsDraft ?? savedSms;
  const [dispatchRuleId, setDispatchRuleId] = useState<DispatchRuleId | "">(
    store.dispatchRuleId ?? "",
  );
  const availableDispatchRules = store.availableDispatchRules ?? [];
  const canUseDispatch = availableDispatchRules.length > 0;
  const [nextOwner, setNextOwner] = useState("");
  const [saved, setSaved] = useAutoDismissState(false);
  const canManage = membership.role !== "EMPLOYEE";
  const fieldsDisabled = !canManage || busy;

  useEffect(() => {
    setSaved(false);
  }, [
    cashSettings,
    payoutSettings,
    name,
    timezone,
    commission,
    autoDiscountEnabled,
    autoDiscountThreshold,
    autoDiscountAmount,
    giftCardDiscountEnabled,
    giftCardDiscountThreshold,
    giftCardDiscountPercent,
    closingDefaultLocale,
    automaticDispatchEnabled,
    excludeHighlightedFromDispatch,
    dispatchRuleId,
  ]);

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
    <section
      className={`manage-section store-settings-layout${canManage ? " store-settings-layout--managed" : ""}`}
    >
      <form
        className="manage-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (fieldsDisabled || (automaticDispatchEnabled && !dispatchRuleId)) return;
          setSaved(false);
          void run(async () => {
            const thresholdCents = autoDiscountThreshold.trim()
              ? parseMoney(autoDiscountThreshold, "自动折扣应用门槛")
              : 0;
            const amountCents = autoDiscountAmount.trim()
              ? parseMoney(autoDiscountAmount, "自动折扣额度")
              : 0;
            const giftCardThresholdCents = giftCardDiscountEnabled
              ? parseMoney(giftCardDiscountThreshold, "礼物卡自动折扣门槛")
              : 0;
            const giftCardDiscountBps = giftCardDiscountEnabled
              ? parsePercent(giftCardDiscountPercent, "礼物卡自动折扣")
              : 0;
            await apiRequest(`/stores/${store.id}`, {
              method: "PATCH",
              idempotent: true,
              body: {
                version: store.version,
                ...cashSettlementPayload(cashSettings),
                payrollPayoutRules: payrollPayoutPayload(payoutSettings),
                name,
                timezone,
                globalCommissionBps: parsePercent(commission, "全店默认提成"),
                mondayThursdayAutoDiscountEnabled: autoDiscountEnabled,
                mondayThursdayAutoDiscountThresholdCents: thresholdCents,
                mondayThursdayAutoDiscountAmountCents: amountCents,
                giftCardAutoDiscountEnabled: giftCardDiscountEnabled,
                giftCardAutoDiscountThresholdCents: giftCardThresholdCents,
                giftCardAutoDiscountBps: giftCardDiscountBps,
                closingDefaultLocale,
                automaticDispatchEnabled,
                excludeHighlightedFromDispatch,
                ...(canUseDispatch ? { dispatchRuleId: dispatchRuleId || null } : {}),
                ...(smsDraft
                  ? {
                      dispatchSms: dispatchSmsPayload(
                        { ...smsDraft, enabled: automaticDispatchEnabled && smsDraft.enabled },
                        savedSms,
                      ),
                    }
                  : {}),
              },
            });
            await reload(
              automaticDispatchEnabled !== store.automaticDispatchEnabled ||
                (canUseDispatch && (dispatchRuleId || null) !== (store.dispatchRuleId ?? null)),
            );
            setSmsDraft(null);
            setSaved(true);
          });
        }}
      >
        <section className="store-settings-group">
          <div className="manage-heading">
            <h2>基础资料</h2>
          </div>
          <div className="manage-form-grid">
            <label>
              店铺名称
              <input
                disabled={fieldsDisabled}
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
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
                onChange={(event) => setTimezone(event.target.value)}
              >
                {timezoneOptions.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </label>
            <label>
              全店默认提成（%）
              <NumericInput
                disabled={fieldsDisabled}
                inputMode="decimal"
                required
                value={commission}
                onChange={(event) => setCommission(event.target.value)}
              />
            </label>
            <label>
              个人日结默认语言
              <select
                disabled={fieldsDisabled}
                value={closingDefaultLocale}
                onChange={(event) =>
                  setClosingDefaultLocale(event.target.value as "zh_CN" | "en_US")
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
          <details className="support-details">
            <summary>提成优先级</summary>
            <p>员工项目专属比例 → 员工默认比例 → 项目默认比例 → 全店默认比例。</p>
            <p>保存员工提成后会重算未日结的当前营业日。已日结和历史记工保留原快照。</p>
          </details>
        </section>
        <section className="store-settings-group">
          <h2>排工与通知</h2>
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
              setAutomaticDispatchEnabled(enabled);
              if (!enabled && sms.enabled) setSmsDraft({ ...sms, enabled: false });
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
                        aria-describedby={dispatchRuleId ? "dispatch-rule-help" : undefined}
                        onChange={(event) =>
                          setDispatchRuleId(event.target.value as DispatchRuleId | "")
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
              savedEnabled={savedSms.enabled}
              onChange={(next) => {
                setSaved(false);
                setSmsDraft(next);
              }}
            />
          )}
          <StoreSettingRule
            title="高亮记工默认不算排工"
            description="新增高亮记工或将记工标为高亮时，自动勾选「不算排工」。可在记工详情中取消。"
            enabled={excludeHighlightedFromDispatch}
            disabled={fieldsDisabled}
            onChange={setExcludeHighlightedFromDispatch}
          />
        </section>
        <section className="store-settings-group">
          <h2>自动优惠</h2>
          <StoreSettingRule
            title="周一至周四自动折扣"
            description="按记工所属营业日判断；非高亮记工达到折前大费门槛后自动添加。"
            enabled={autoDiscountEnabled}
            disabled={fieldsDisabled}
            onChange={setAutoDiscountEnabled}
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
                  onChange={(event) => setAutoDiscountThreshold(event.target.value)}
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
                  onChange={(event) => setAutoDiscountAmount(event.target.value)}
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
            onChange={setGiftCardDiscountEnabled}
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
                  onChange={(event) => setGiftCardDiscountThreshold(event.target.value)}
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
                  onChange={(event) => setGiftCardDiscountPercent(event.target.value)}
                />
              </label>
            </div>
            <p className="field-help">历史记录保留售出时的折扣规则。</p>
          </StoreSettingRule>
        </section>
        <section className="store-settings-group">
          <h2>工资与现金</h2>
          <PayrollPayoutSettings
            value={payoutSettings}
            onChange={setPayoutSettings}
            disabled={fieldsDisabled}
            savedRules={store.payrollPayoutSettings}
          />
          <CashSettlementSettings
            value={cashSettings}
            onChange={setCashSettings}
            disabled={fieldsDisabled}
          />
        </section>
        {canManage && (
          <div className="store-settings-actions">
            {saved && (
              <p className="success-banner" role="status">
                ✓ 店铺设置已保存
              </p>
            )}
            <button
              className="primary-action"
              disabled={busy || (automaticDispatchEnabled && !dispatchRuleId)}
              type="submit"
            >
              {busy ? "正在保存…" : "保存店铺设置"}
            </button>
          </div>
        )}
      </form>
      {canManage && (
        <MacMessagesDevice storeId={store.id} timezone={store.timezone} busy={busy} run={run} />
      )}
      {membership.role === "OWNER" && (
        <section className="manage-card danger-zone">
          <div className="manage-heading">
            <h2>店主转移与删除店铺</h2>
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
      )}
    </section>
  );
}

export function CatalogPanel({
  storeId,
  canManage,
  catalog,
  busy,
  run,
  reload,
}: {
  storeId: string;
  canManage: boolean;
  catalog: CatalogResponse;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
}) {
  const active = [...catalog.serviceItems, ...catalog.addonItems, ...catalog.discountItems].filter(
    (item) => !item.deletedAt && item.isEnabled,
  ).length;
  const reordering = useRef(false);

  function moveItem(type: CatalogKind, items: CatalogItem[], itemId: string, targetId: string) {
    if (!canManage || busy || reordering.current || itemId === targetId) return;
    const from = items.findIndex((item) => item.id === itemId);
    const to = items.findIndex((item) => item.id === targetId);
    if (from < 0 || to < 0) return;
    const reordered = [...items];
    reordered.splice(to, 0, reordered.splice(from, 1)[0]!);

    reordering.current = true;
    void run(async () => {
      try {
        await apiRequest(`/stores/${storeId}/catalog/reorder`, {
          method: "POST",
          idempotent: true,
          body: { type, items: reordered.map((item) => ({ id: item.id, version: item.version })) },
        });
        await reload();
      } finally {
        reordering.current = false;
      }
    });
  }

  return (
    <section className="manage-section">
      <section className="manage-card">
        <div className="manage-heading">
          <span className="status-chip">{active} 项启用</span>
        </div>
        <CatalogGroup
          title="主要项目"
          type="SERVICE"
          items={catalog.serviceItems}
          emptyText="还没有主要项目。"
          storeId={storeId}
          canManage={canManage}
          busy={busy}
          run={run}
          reload={reload}
          moveItem={moveItem}
        />
        <CatalogGroup
          title="额外项目"
          type="ADDON"
          items={catalog.addonItems}
          emptyText="还没有额外项目。"
          storeId={storeId}
          canManage={canManage}
          busy={busy}
          run={run}
          reload={reload}
          moveItem={moveItem}
        />
        <CatalogGroup
          title="折扣项目"
          type="DISCOUNT"
          items={catalog.discountItems}
          emptyText="还没有折扣项目。"
          storeId={storeId}
          canManage={canManage}
          busy={busy}
          run={run}
          reload={reload}
          moveItem={moveItem}
        />
      </section>
    </section>
  );
}

type CatalogDrag = {
  itemId: string;
  pointerId: number;
  startY: number;
  clientY: number;
  listVersion: string;
  moved: boolean;
};
type CatalogDrop = { itemId: string; targetId: string; edge: "before" | "after" };

function catalogEditorKey(item: CatalogItem) {
  // Reordering changes positions and versions while leaving the editor's inputs intact.
  const values =
    "priceOptions" in item
      ? [
          item.fullName,
          item.defaultCommissionBps,
          item.priceOptions.map(
            ({
              durationMinutes,
              priceCents,
              priceOptionLabel,
              automaticDiscountAmountCents,
              automaticDiscountRateBps,
            }) => [
              durationMinutes,
              priceCents,
              priceOptionLabel,
              automaticDiscountAmountCents,
              automaticDiscountRateBps,
            ],
          ),
        ]
      : [
          item.name,
          item.amountCents,
          "rateBps" in item ? item.rateBps : [item.durationMinutes, item.defaultCommissionBps],
        ];
  return JSON.stringify([item.id, item.shortName, item.isEnabled, item.deletedAt, ...values]);
}

function CatalogGroup({
  title,
  type,
  items,
  emptyText,
  storeId,
  canManage,
  busy,
  run,
  reload,
  moveItem,
}: {
  title: string;
  type: CatalogKind;
  items: CatalogItem[];
  emptyText: string;
  storeId: string;
  canManage: boolean;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
  moveItem: (type: CatalogKind, items: CatalogItem[], itemId: string, targetId: string) => void;
}) {
  const { locale } = useLanguage();
  const [showCreate, setShowCreate] = useState(false);
  const activeItems = items.filter((item) => !item.deletedAt);
  const enabledItems = activeItems.filter((item) => item.isEnabled);
  const listVersion = activeItems.map(({ id, version }) => `${id}:${version}`).join(" ");
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<CatalogDrag | null>(null);
  const scrollFrame = useRef(0);
  const [preview, setPreview] = useState<CatalogDrop | null>(null);

  const clearDrag = useCallback(() => {
    drag.current = null;
    cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = 0;
    setPreview(null);
  }, []);

  useEffect(() => {
    clearDrag();
    return () => cancelAnimationFrame(scrollFrame.current);
  }, [busy, canManage, clearDrag, listVersion]);

  function dropAt(itemId: string, clientY: number): CatalogDrop {
    const rows = Array.from(
      list.current?.querySelectorAll<HTMLElement>("[data-catalog-sort-id]") ?? [],
    );
    const from = rows.findIndex((row) => row.dataset.catalogSortId === itemId);
    let to = from;
    for (const [index, row] of rows.entries()) {
      if (index === from) continue;
      const { top, height } = row.getBoundingClientRect();
      if (clientY < top + height / 2) {
        if (index < from) to = index;
        break;
      }
      if (index > from) to = index;
    }
    return {
      itemId,
      targetId: rows[to]?.dataset.catalogSortId ?? itemId,
      edge: to < from ? "before" : "after",
    };
  }

  function updateDrag() {
    scrollFrame.current = 0;
    const current = drag.current;
    const bounds = list.current?.getBoundingClientRect();
    if (!current || !bounds) return;

    const edge = 72;
    const bottom = window.innerHeight - edge;
    const scrollTop = document.body.scrollTop;
    if (current.clientY < edge && bounds.top < edge) {
      document.body.scrollTop -= Math.min(16, (edge - current.clientY) / 4);
    } else if (current.clientY > bottom && bounds.bottom > bottom) {
      document.body.scrollTop += Math.min(16, (current.clientY - bottom) / 4);
    }
    const next = dropAt(current.itemId, current.clientY);
    setPreview((previous) =>
      previous?.itemId === next.itemId && previous.targetId === next.targetId ? previous : next,
    );
    if (document.body.scrollTop !== scrollTop)
      scrollFrame.current = requestAnimationFrame(updateDrag);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, itemId: string) {
    if (busy || drag.current || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      itemId,
      pointerId: event.pointerId,
      startY: event.clientY,
      clientY: event.clientY,
      listVersion,
      moved: false,
    };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (
      !current ||
      current.pointerId !== event.pointerId ||
      busy ||
      current.listVersion !== listVersion
    )
      return;
    current.clientY = event.clientY;
    if (!current.moved && Math.abs(current.clientY - current.startY) < 4) return;
    current.moved = true;
    if (scrollFrame.current === 0) updateDrag();
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const moved = current.moved || Math.abs(event.clientY - current.startY) >= 4;
    clearDrag();
    if (cancelled || busy || !moved || current.listVersion !== listVersion) return;
    const { itemId, targetId } = dropAt(current.itemId, event.clientY);
    moveItem(type, activeItems, itemId, targetId);
  }

  return (
    <section className="catalog-group">
      <div className="catalog-group-heading">
        <div className="catalog-group-title">
          <h2>{title}</h2>
        </div>
        <div className="catalog-group-tools">
          <span>{`${enabledItems.length} 项启用 · ${activeItems.length} 项`}</span>
          {canManage && (
            <button
              className="secondary-action compact catalog-add-toggle"
              type="button"
              aria-expanded={showCreate}
              onClick={() => setShowCreate((current) => !current)}
            >
              {showCreate ? "收起新增" : `＋ 新增${title}`}
            </button>
          )}
        </div>
      </div>
      {canManage && showCreate && (
        <CatalogCreateForm
          storeId={storeId}
          kind={type}
          busy={busy}
          run={run}
          reload={reload}
          onCreated={() => setShowCreate(false)}
        />
      )}
      <div
        ref={list}
        className="catalog-list"
        onPointerMove={moveDrag}
        onPointerUp={finishDrag}
        onPointerCancel={(event) => finishDrag(event, true)}
        onLostPointerCapture={(event) => finishDrag(event, true)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && drag.current) {
            event.preventDefault();
            clearDrag();
          }
        }}
      >
        {items.length ? (
          items.map((item) => {
            const activeIndex = activeItems.findIndex((candidate) => candidate.id === item.id);
            const label =
              locale === "en-US" ? `Reorder ${item.shortName}` : `调整 ${item.shortName} 的顺序`;
            const moveAdjacent = (direction: -1 | 1) => {
              const target = activeItems[activeIndex + direction];
              if (target) moveItem(type, activeItems, item.id, target.id);
            };
            return (
              <CatalogItemEditor
                key={catalogEditorKey(item)}
                storeId={storeId}
                type={type}
                item={item}
                canManage={canManage}
                busy={busy}
                run={run}
                reload={reload}
                canMoveUp={activeIndex > 0}
                canMoveDown={activeIndex >= 0 && activeIndex < activeItems.length - 1}
                onMove={moveAdjacent}
                dragging={preview?.itemId === item.id}
                dropEdge={
                  preview?.targetId === item.id && preview.itemId !== item.id
                    ? preview.edge
                    : undefined
                }
                moveHandle={
                  canManage &&
                  !item.deletedAt && (
                    <button
                      className="catalog-move-handle"
                      type="button"
                      title={label}
                      aria-label={label}
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      aria-disabled={busy || undefined}
                      disabled={activeItems.length < 2}
                      draggable={false}
                      onPointerDown={(event) => startDrag(event, item.id)}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                        event.preventDefault();
                        if (!drag.current) moveAdjacent(event.key === "ArrowUp" ? -1 : 1);
                      }}
                    >
                      <UiIcon name="grip" />
                    </button>
                  )
                }
              />
            );
          })
        ) : (
          <p className="empty-state">{emptyText}</p>
        )}
      </div>
    </section>
  );
}

function CatalogCreateForm({
  storeId,
  kind,
  busy,
  run,
  reload,
  onCreated,
}: {
  storeId: string;
  kind: CatalogKind;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [amount, setAmount] = useState("");
  const [percentage, setPercentage] = useState(false);
  const [duration, setDuration] = useState("");
  const [priceOptions, setPriceOptions] = useState(() => [newPriceOption()]);
  const [commission, setCommission] = useState("");
  const label = kind === "SERVICE" ? "主要项目" : kind === "ADDON" ? "额外项目" : "折扣项目";
  return (
    <form
      className={`catalog-create catalog-create--${kind.toLowerCase()}`}
      data-motion-content
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const body =
            kind === "SERVICE"
              ? {
                  type: kind,
                  fullName: name,
                  shortName,
                  priceOptions: priceOptionsPayload(priceOptions),
                }
              : kind === "ADDON"
                ? {
                    type: kind,
                    name,
                    shortName,
                    amountCents: parseMoney(amount, "项目金额"),
                    durationMinutes: duration.trim() ? Number(duration) : null,
                  }
                : {
                    type: kind,
                    name,
                    shortName,
                    amountCents: percentage ? 0 : parseMoney(amount, "折扣金额"),
                    ...(percentage ? { rateBps: parsePercent(amount, "折扣比例") } : {}),
                  };
          if (kind !== "DISCOUNT" && commission.trim())
            Object.assign(body, { defaultCommissionBps: parsePercent(commission, "项目默认提成") });
          await apiRequest(`/stores/${storeId}/catalog/items`, {
            method: "POST",
            idempotent: true,
            body,
          });
          setName("");
          setShortName("");
          setAmount("");
          setDuration("");
          setCommission("");
          setPercentage(false);
          setPriceOptions([newPriceOption()]);
          await reload();
          onCreated();
        });
      }}
    >
      <div className="catalog-create-heading">
        <h3>{`新增${label}`}</h3>
        <button className="close-button" type="button" onClick={onCreated}>
          关闭
        </button>
      </div>
      <label className="catalog-field catalog-field--name">
        <span>{kind === "SERVICE" ? "项目全名" : "名称"}</span>
        <input
          required
          aria-label={`${label}名称`}
          placeholder={kind === "SERVICE" ? "例如 Body Massage" : "填写名称"}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="catalog-field catalog-field--short-name">
        <span>简称</span>
        <input
          required
          aria-label={`${label}简称`}
          maxLength={30}
          placeholder="记工卡片上显示"
          value={shortName}
          onChange={(event) => setShortName(event.target.value)}
        />
      </label>
      {kind !== "SERVICE" && (
        <>
          {kind === "DISCOUNT" && (
            <label className="catalog-field">
              <span>折扣类型</span>
              <select
                value={percentage ? "percentage" : "fixed"}
                onChange={(event) => setPercentage(event.target.value === "percentage")}
              >
                <option value="fixed">固定金额</option>
                <option value="percentage">按百分比</option>
              </select>
            </label>
          )}
          <label className="catalog-field catalog-field--amount">
            <span>
              {kind === "DISCOUNT"
                ? percentage
                  ? "折扣比例（%）"
                  : "折扣金额（美元）"
                : "金额（美元）"}
            </span>
            <NumericInput
              required
              aria-label={`${label}${percentage ? "比例" : "金额"}`}
              inputMode="decimal"
              placeholder={percentage ? "例如 10" : "0.00"}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
        </>
      )}
      {kind === "ADDON" && (
        <label className="catalog-field catalog-field--duration">
          <span>时间（分钟）</span>
          <NumericInput
            aria-label="额外项目分钟"
            inputMode="numeric"
            placeholder="可留空"
            value={duration}
            onChange={(event) => setDuration(event.target.value)}
          />
        </label>
      )}
      {kind !== "DISCOUNT" && (
        <label className="catalog-field catalog-field--commission">
          <span>默认提成（%）</span>
          <NumericInput
            aria-label={`${label}默认提成`}
            inputMode="decimal"
            placeholder="可留空"
            value={commission}
            onChange={(event) => setCommission(event.target.value)}
          />
        </label>
      )}
      {kind === "SERVICE" && (
        <ServicePriceOptions options={priceOptions} setOptions={setPriceOptions} />
      )}
      <div className="catalog-form-actions">
        <button
          className="primary-action compact"
          disabled={busy}
          type="submit"
        >{`新增${label}`}</button>
      </div>
    </form>
  );
}

function CatalogItemEditor({
  storeId,
  type,
  item,
  canManage,
  busy,
  run,
  reload,
  canMoveUp,
  canMoveDown,
  onMove,
  moveHandle,
  dragging,
  dropEdge,
}: {
  storeId: string;
  type: CatalogKind;
  item: CatalogItem;
  canManage: boolean;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (direction: -1 | 1) => void;
  moveHandle: ReactNode;
  dragging: boolean;
  dropEdge: CatalogDrop["edge"] | undefined;
}) {
  const decision = useDecision();
  const { t } = useLanguage();
  const service = type === "SERVICE" ? (item as ServiceItem) : null;
  const addon = type === "ADDON" ? (item as AddonItem) : null;
  const discount = type === "DISCOUNT" ? (item as DiscountItem) : null;
  const [name, setName] = useState(service?.fullName ?? addon?.name ?? discount?.name ?? "");
  const [shortName, setShortName] = useState(item.shortName);
  const [amount, setAmount] = useState(
    discount?.rateBps != null
      ? (discount.rateBps / 100).toString()
      : formatMoneyInput(addon?.amountCents ?? discount?.amountCents ?? 0),
  );
  const [percentage, setPercentage] = useState(discount?.rateBps != null);
  const [duration, setDuration] = useState((addon?.durationMinutes ?? "").toString());
  const [priceOptions, setPriceOptions] = useState(
    () => service?.priceOptions.map(savedPriceOption) ?? [],
  );
  const savedCommission =
    service?.defaultCommissionBps === null || addon?.defaultCommissionBps === null
      ? ""
      : ((service?.defaultCommissionBps ?? addon?.defaultCommissionBps ?? 0) / 100).toString();
  const [commission, setCommission] = useState(savedCommission);
  const [isEnabled, setIsEnabled] = useState(item.isEnabled);
  const [editing, setEditing] = useState(false);
  const deleted = Boolean(item.deletedAt);
  const amountCents = addon?.amountCents ?? discount?.amountCents ?? 0;

  function cancelEditing() {
    setName(service?.fullName ?? addon?.name ?? discount?.name ?? "");
    setShortName(item.shortName);
    setPercentage(discount?.rateBps != null);
    setAmount(
      discount?.rateBps != null
        ? (discount.rateBps / 100).toString()
        : formatMoneyInput(addon?.amountCents ?? discount?.amountCents ?? 0),
    );
    setDuration((addon?.durationMinutes ?? "").toString());
    setPriceOptions(service?.priceOptions.map(savedPriceOption) ?? []);
    setCommission(savedCommission);
    setIsEnabled(item.isEnabled);
    setEditing(false);
  }

  return (
    <article
      className={`catalog-item catalog-item--${type.toLowerCase()} ${deleted ? "deleted" : ""}`}
      data-catalog-sort-id={deleted ? undefined : item.id}
      data-catalog-dragging={dragging || undefined}
      data-catalog-drop-edge={dropEdge}
    >
      <div className={`catalog-item-heading${editing ? " catalog-item-heading--editing" : ""}`}>
        <div className="catalog-summary">
          <div className="catalog-summary-name">
            {moveHandle}
            <div className="catalog-summary-title">
              <strong>{item.shortName}</strong>
              {!editing && <span>{service?.fullName ?? addon?.name ?? discount?.name}</span>}
            </div>
          </div>
          {!editing && (
            <div className="catalog-summary-facts">
              {service ? (
                service.priceOptions.map((option) => (
                  <PriceOptionSummary key={option.id} option={option} />
                ))
              ) : (
                <em>
                  {type === "DISCOUNT"
                    ? discount?.rateBps != null
                      ? `-${discount.rateBps / 100}%`
                      : `-${money(amountCents)}`
                    : money(amountCents)}
                </em>
              )}
              {addon && (
                <em>
                  {addon.durationMinutes === null ? "不增加时长" : `${addon.durationMinutes} 分钟`}
                </em>
              )}
              {type !== "DISCOUNT" && (
                <em>{savedCommission ? `默认提成 ${savedCommission}%` : "无项目默认提成"}</em>
              )}
              <small className={deleted || !item.isEnabled ? "inactive" : ""}>
                {deleted ? "已删除，可恢复" : item.isEnabled ? "启用中" : "已停用"}
              </small>
            </div>
          )}
        </div>
        <div className="catalog-item-actions">
          {canManage && !deleted && (
            <div className="catalog-order-actions" aria-label={`${item.shortName}排序`}>
              <button
                className="secondary-action compact"
                aria-label={editing ? t("上移") : undefined}
                disabled={busy || !canMoveUp}
                type="button"
                onClick={() => void onMove(-1)}
              >
                {editing ? <UiIcon name="arrow-up" /> : "↑ 上移"}
              </button>
              <button
                className="secondary-action compact"
                aria-label={editing ? t("下移") : undefined}
                disabled={busy || !canMoveDown}
                type="button"
                onClick={() => void onMove(1)}
              >
                {editing ? <UiIcon name="arrow-down" /> : "↓ 下移"}
              </button>
            </div>
          )}
          {canManage && !deleted && (
            <button
              className="secondary-action compact"
              type="button"
              aria-expanded={editing}
              onClick={() => (editing ? cancelEditing() : setEditing(true))}
            >
              {editing ? "收起" : "修改"}
            </button>
          )}
          {canManage && deleted && (
            <button
              className="primary-action compact"
              disabled={busy}
              type="button"
              onClick={() =>
                void run(async () => {
                  await apiRequest(`/stores/${storeId}/catalog/items/${item.id}/restore`, {
                    method: "POST",
                    idempotent: true,
                    body: { type, version: item.version },
                  });
                  await reload();
                })
              }
            >
              恢复项目
            </button>
          )}
        </div>
      </div>
      {canManage && !deleted && editing && (
        <div
          className={`catalog-edit-panel catalog-edit-panel--${type.toLowerCase()}`}
          data-motion-content
        >
          <label className="catalog-field catalog-field--name">
            <span>{service ? "项目全名" : "名称"}</span>
            <input
              aria-label={`${item.shortName}名称`}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="catalog-field catalog-field--short-name">
            <span>简称</span>
            <input
              aria-label={`${item.shortName}简称`}
              value={shortName}
              onChange={(event) => setShortName(event.target.value)}
            />
          </label>
          {!service && (
            <>
              {discount && (
                <label className="catalog-field">
                  <span>折扣类型</span>
                  <select
                    value={percentage ? "percentage" : "fixed"}
                    onChange={(event) => setPercentage(event.target.value === "percentage")}
                  >
                    <option value="fixed">固定金额</option>
                    <option value="percentage">按百分比</option>
                  </select>
                </label>
              )}
              <label className="catalog-field catalog-field--amount">
                <span>
                  {discount ? (percentage ? "折扣比例（%）" : "折扣金额（美元）") : "金额（美元）"}
                </span>
                <NumericInput
                  aria-label={`${item.shortName}${percentage ? "比例" : "金额"}`}
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </label>
            </>
          )}
          {addon && (
            <label className="catalog-field catalog-field--duration">
              <span>时间（分钟）</span>
              <NumericInput
                aria-label={`${item.shortName}分钟`}
                inputMode="numeric"
                placeholder="可留空"
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
              />
            </label>
          )}
          {type !== "DISCOUNT" && (
            <label className="catalog-field catalog-field--commission">
              <span>默认提成（%）</span>
              <NumericInput
                aria-label={`${item.shortName}提成`}
                inputMode="decimal"
                placeholder="可留空"
                value={commission}
                onChange={(event) => setCommission(event.target.value)}
              />
            </label>
          )}
          <label className="catalog-enabled-toggle">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(event) => setIsEnabled(event.target.checked)}
            />
            <span>启用</span>
          </label>
          {service && (
            <ServicePriceOptions
              options={priceOptions}
              setOptions={setPriceOptions}
              itemName={item.shortName}
              compact
            />
          )}
          <div className="catalog-edit-actions">
            <button
              className="table-action danger"
              disabled={busy}
              type="button"
              onClick={async () => {
                const reason = await decision.prompt("请填写删除项目原因", {
                  action: "删除",
                  required: true,
                  danger: true,
                });
                if (!reason?.trim()) return;
                void run(async () => {
                  await apiRequest(`/stores/${storeId}/catalog/items/${item.id}`, {
                    method: "DELETE",
                    idempotent: true,
                    body: { type, version: item.version, reason: reason.trim() },
                  });
                  await reload();
                });
              }}
            >
              删除项目
            </button>
            <div className="catalog-edit-actions__save">
              <button
                className="secondary-action compact"
                disabled={busy}
                type="button"
                onClick={cancelEditing}
              >
                取消
              </button>
              <button
                className="primary-action compact"
                disabled={busy}
                type="button"
                onClick={() =>
                  void run(async () => {
                    const body = service
                      ? {
                          type,
                          version: item.version,
                          fullName: name,
                          shortName,
                          priceOptions: priceOptionsPayload(priceOptions),
                          defaultCommissionBps: parsePercent(commission, "项目默认提成", true),
                          isEnabled,
                        }
                      : addon
                        ? {
                            type,
                            version: item.version,
                            name,
                            shortName,
                            amountCents: parseMoney(amount, "项目金额"),
                            durationMinutes: duration.trim() ? Number(duration) : null,
                            defaultCommissionBps: parsePercent(commission, "项目默认提成", true),
                            isEnabled,
                          }
                        : {
                            type,
                            version: item.version,
                            name,
                            shortName,
                            amountCents: percentage ? 0 : parseMoney(amount, "折扣金额"),
                            rateBps: percentage ? parsePercent(amount, "折扣比例") : null,
                            isEnabled,
                          };
                    await apiRequest(`/stores/${storeId}/catalog/items/${item.id}`, {
                      method: "PATCH",
                      idempotent: true,
                      body,
                    });
                    await reload();
                    setEditing(false);
                  })
                }
              >
                保存修改
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export function AuditPanel({ storeId, members }: { storeId: string; members: StoreMember[] }) {
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useAutoDismissState("");
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [entityType, setEntityType] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  const params = useMemo(() => {
    const value = new URLSearchParams({ limit: "30" });
    if (action) value.set("action", action);
    if (actor) value.set("actorMembershipId", actor);
    if (entityType) value.set("entityType", entityType);
    if (dateFrom) value.set("dateFrom", dateFrom);
    if (dateTo) value.set("dateTo", dateTo);
    return value;
  }, [action, actor, entityType, dateFrom, dateTo]);
  const load = useCallback(
    async (append = false) => {
      const request = ++generation.current;
      setLoading(true);
      setError("");
      try {
        const query = new URLSearchParams(params);
        if (append && cursor) query.set("cursor", cursor);
        const page = await apiRequest<AuditLogPage>(`/stores/${storeId}/audit-logs?${query}`);
        if (request !== generation.current || !mounted.current) return;
        setItems((current) => (append ? [...current, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch (caught) {
        if (request === generation.current && mounted.current) setError(errorMessage(caught));
      } finally {
        if (request === generation.current && mounted.current) setLoading(false);
      }
    },
    [storeId, params, cursor],
  );
  useEffect(() => {
    void load(false);
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="manage-section">
      <section className="manage-card">
        <div className="manage-heading">
          <h2>操作历史</h2>
        </div>
        <div className="audit-filters">
          <label>
            开始营业日
            <input
              type="date"
              value={dateFrom}
              onChange={(event) => setDateFrom(event.target.value)}
            />
          </label>
          <label>
            结束营业日
            <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
          </label>
          <label>
            操作类型
            <select value={action} onChange={(event) => setAction(event.target.value)}>
              <option value="">全部操作</option>
              {Object.entries(actionText).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            对象类型
            <select value={entityType} onChange={(event) => setEntityType(event.target.value)}>
              <option value="">全部对象</option>
              {Object.entries(entityText).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            操作人
            <select value={actor} onChange={(event) => setActor(event.target.value)}>
              <option value="">全部成员</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </label>
          <button
            className="secondary-action compact"
            type="button"
            disabled={loading}
            onClick={() => void load(false)}
          >
            刷新
          </button>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="audit-list">
          {items.map((item) => (
            <article key={item.id}>
              <div className="audit-record-heading">
                <span className="audit-icon" aria-hidden="true">
                  <UiIcon name="log" />
                </span>
                <div className="audit-record-summary">
                  <strong>{actionText[item.action] ?? "其他系统操作"}</strong>
                  <span>
                    {item.actor?.displayName ?? "系统"} · {formatTime(item.createdAt)}
                    {item.businessDate ? ` · 营业日 ${item.businessDate.slice(0, 10)}` : ""}
                  </span>
                </div>
                <div className="audit-record-actions">
                  {item.undo?.undone && <span className="field-help">已撤销</span>}
                  <button
                    type="button"
                    className="table-action"
                    aria-expanded={expanded === item.id}
                    aria-controls={`audit-details-${item.id}`}
                    onClick={() => setExpanded((current) => (current === item.id ? null : item.id))}
                  >
                    {expanded === item.id ? "收起" : "详情"}
                  </button>
                </div>
              </div>
              {expanded === item.id && (
                <div id={`audit-details-${item.id}`} data-motion-content>
                  {item.undo?.reason && (
                    <p className="field-help audit-undo-reason">{item.undo.reason}</p>
                  )}
                  <AuditDetails
                    item={item}
                    entityLabel={entityText[item.entityType] ?? "其他对象"}
                  />
                </div>
              )}
            </article>
          ))}
          {!loading && items.length === 0 && (
            <p className="empty-state">没有符合条件的审计记录。</p>
          )}
        </div>
        {loading && <p className="empty-state">正在读取审计记录…</p>}
        {cursor && (
          <button
            className="secondary-action"
            disabled={loading}
            type="button"
            onClick={() => void load(true)}
          >
            加载更多
          </button>
        )}
      </section>
    </section>
  );
}
