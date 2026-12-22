"use client";

import { useLanguage } from "../language-provider";
import { useScopedRead } from "../use-scoped-read";
import { useDecision } from "../decision-dialog";

import { appHref } from "../../lib/demo-mode";

import { useAutoDismissState } from "../use-auto-dismiss-state";

import { ExpensesPanel } from "./expenses-panel";
import { PayrollLedger } from "./payroll-ledger";
import { FinanceDetailsDialog } from "./finance-details-dialog";
import { useSelectionIndicator, withButtonMotion } from "../ui/interaction-motion";
import { AnalyticsPanel } from "./analytics-panel";

import { browserStorage } from "../../lib/browser-storage";
import { bootHintMatches, readStoreBootHint, saveStoreBootHint } from "../../lib/store-boot-hint";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { LatestRequest } from "../../lib/latest-request";
import { ApiError, apiRequest, errorMessage } from "../../lib/api";
import { hasBlockingClosingWarnings, hasUnsettledClosingCash } from "../../lib/closing";
import { formatUsdPrecise } from "../../lib/money";
import { isDailyCashSettled } from "../../lib/payroll-settlement";
import type {
  CashSettlementResponse,
  CashSettlementRow,
  CatalogResponse,
  ClosingPreview,
  ClosingDeliveryItem,
  CurrentBusinessDay,
  EmployeeClosingPreview,
  FinanceSummaryResponse,
  FinanceCompactDetailsResponse,
  GiftCardLedgerResponse,
  MeResponse,
  MembershipSummary,
  PayrollSettlement,
  StoreMember,
  StoreDetails,
  StoreRole,
  WorkRecord,
} from "../../lib/types";
import { useStoreRealtime } from "../../lib/realtime";
import { isBoardIndependentChange, isWorkRecordChange } from "../../lib/realtime-scope";
import type { RealtimeChange } from "../../lib/realtime";
import { Workspace } from "../app-nav";
import { useClosingDeliveries } from "../use-closing-deliveries";
import { ClosingDeliveryQueue } from "../closing-delivery-queue";
import { EmployeeClosingSummary } from "../employee-closing";
import { CashClosingConfirm } from "../cash-closing-confirm";
import { FloatingAiAssistant } from "../floating-ai-assistant";
import { RecordEditor } from "../record-editor";
import { GiftCardLedger } from "./gift-card-ledger";
import { BusinessDatePicker } from "../business-date-picker";
import { EmployeeSettlementPanel } from "./employee-settlement-panel";
import {
  CashSettlementDetails,
  CashSettlementStatus,
  ClosingEmployeeTable,
} from "./closing-employee-table";
import { PayrollEntryForm } from "./payroll-entry-form";
import { EmployeeSubtotalSection, useEmployeeSummaryDeliveries } from "./employee-subtotal-section";
import { dateOnly } from "./date-utils";
import { MonthlySummaryDashboard } from "./monthly-summary-dashboard";
import { monthlyQuery, monthlyRanges, type MonthlyHighlightFilter } from "./monthly-summary";
import {
  financeNavigationTabs,
  resolveFinanceTab,
  type FinanceTab,
} from "../../lib/app-navigation";
import { useNavigationTab } from "../use-navigation-tab";
function money(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  return formatUsdPrecise(cents);
}

/**
 * Entities that no closing delivery list reads (it reads delivery rows, the agent, the closed closing and member
 * names). Cash, work-record and payroll events re-read the closing preview but not the delivery queue; full resyncs,
 * closings, memberships and unknown entities still refresh it.
 */
const closingDeliveryIndependentEntities = new Set([
  "work_record",
  "daily_cash_settlement",
  "payroll_settlement",
  "gift_card_sale",
  "expense_item",
  "shift",
  "daily_employee_row",
  "daily_board",
]);
function closingDeliveriesUnaffected(change: RealtimeChange): boolean {
  return (
    !change.full &&
    change.changes.length > 0 &&
    change.changes.every((item) => closingDeliveryIndependentEntities.has(item.entityType))
  );
}

/**
 * The store reads the finance page needs once a store and role are known. Started either from the previous page's
 * boot hint (in parallel with `/me`) or after `/me`. A read that is discarded, or not awaited because an earlier one
 * failed, must not surface as an unhandled rejection; awaiting the original promise still throws.
 */
function startFinanceBootReads(storeId: string, role: StoreRole) {
  const current = apiRequest<CurrentBusinessDay>(`/stores/${storeId}/business-days/current`);
  const manager =
    role !== "EMPLOYEE"
      ? Promise.all([
          apiRequest<StoreMember[]>(`/stores/${storeId}/members`),
          apiRequest<CatalogResponse>(`/stores/${storeId}/catalog`),
          apiRequest<StoreDetails>(`/stores/${storeId}`),
        ])
      : null;
  void current.catch(() => undefined);
  void manager?.catch(() => undefined);
  return { current, manager };
}

export function FinancePageClient() {
  const decision = useDecision();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [membership, setMembership] = useState<MembershipSummary | null>(null);
  const [members, setMembers] = useState<StoreMember[]>([]);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [storeDetails, setStoreDetails] = useState<StoreDetails | null>(null);
  const [day, setDay] = useState<CurrentBusinessDay | null>(null);
  const [tab, setTab] = useState<FinanceTab>("summary");
  const tabIndicator = useSelectionIndicator<HTMLElement>(tab);
  const selectTab = useNavigationTab(membership?.role, resolveFinanceTab, setTab);
  const [summary, setSummary] = useState<FinanceSummaryResponse | null>(null);
  const [details, setDetails] = useState<FinanceCompactDetailsResponse | null>(null);
  const [detailsTitle, setDetailsTitle] = useState("财务数据");
  const [cashConfirmScope, setCashConfirmScope] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<WorkRecord | null>(null);
  const [summaryMonth, setSummaryMonth] = useState("");
  const [summaryHighlightFilter, setSummaryHighlightFilter] =
    useState<MonthlyHighlightFilter>("ALL");
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryFailed, setSummaryFailed] = useState(false);
  // Bumped whenever the main summary (re)loads so the monthly comparisons load alongside it, not after it.
  const [summaryGeneration, setSummaryGeneration] = useState(0);
  const [cashDate, setCashDate] = useState("");
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useAutoDismissState("");
  const [notice, setNotice] = useAutoDismissState("");

  const canManage = membership ? membership.role !== "EMPLOYEE" : false;
  const {
    list: closingDeliveries,
    failed: deliveriesFailed,
    refresh: refreshDeliveries,
  } = useClosingDeliveries(
    canManage && tab === "closing" ? membership?.store.id : undefined,
    cashDate,
    tab === "closing",
  );

  const financeParams = useCallback(() => {
    if (!day || !summaryMonth) return new URLSearchParams();
    const range = monthlyRanges(summaryMonth, day.businessDate);
    return monthlyQuery(range.dateFrom, range.dateTo, summaryHighlightFilter);
  }, [summaryMonth, day, summaryHighlightFilter]);

  const summaryRequests = useRef(new LatestRequest()).current;
  const detailRequests = useRef(new LatestRequest()).current;
  const financeScope = `${tab}:${membership?.store.id}:${financeParams()}`;
  const summaryScope = useRef(financeScope);
  summaryScope.current = financeScope;
  summaryRequests.setScope(financeScope);
  detailRequests.setScope(financeScope);
  const currentDayScope = `${tab}:${membership?.store.id}:${cashDate}`;
  const dayScope = useRef(currentDayScope);
  dayScope.current = currentDayScope;
  const storePath = membership ? `/stores/${membership.store.id}` : "";
  const closingPath =
    storePath && tab === "closing" && cashDate ? `${storePath}/closings/${cashDate}` : "";
  const {
    data: cash,
    failed: cashLoadFailed,
    refresh: loadCash,
  } = useScopedRead<CashSettlementResponse>(
    closingPath ? `${storePath}/cash-settlements/${cashDate}` : "",
  );
  const cashData =
    cash?.storeId === membership?.store.id && cash?.businessDate === cashDate ? cash : null;
  const manager = useScopedRead<ClosingPreview>(
    closingPath && canManage ? `${closingPath}/preview` : "",
  );
  const personal = useScopedRead<EmployeeClosingPreview>(
    closingPath && !canManage ? `${closingPath}/members/${membership?.id}/preview` : "",
  );
  const closing = manager.data;
  const myClosing = personal.data;
  const {
    data: payroll,
    failed: payrollFailed,
    refresh: loadPayroll,
  } = useScopedRead<PayrollSettlement[]>(
    storePath && tab === "payroll"
      ? `${storePath}/payroll-settlements${canManage ? "?includeDeleted=true" : ""}`
      : "",
    { retainOnError: true },
  );
  const {
    data: giftCards,
    failed: giftCardsFailed,
    refresh: loadGiftCards,
  } = useScopedRead<GiftCardLedgerResponse>(
    storePath && tab === "giftCards" && canManage ? `${storePath}/gift-card-sales` : "",
  );

  const loadSummary = useCallback(async () => {
    if (!membership || !day || !summaryMonth || summaryScope.current !== financeScope) return;
    const isCurrent = summaryRequests.begin();
    setSummaryGeneration((value) => value + 1);
    setSummaryLoading(true);
    setSummaryFailed(false);
    try {
      const result = await apiRequest<FinanceSummaryResponse>(
        `/stores/${membership.store.id}/finance/summary?${financeParams()}`,
      );
      if (!isCurrent()) return;
      setSummary(result);
      setDetails(null);
    } catch (caught) {
      if (!isCurrent()) return;
      setSummary(null);
      setSummaryFailed(true);
      throw caught;
    } finally {
      if (isCurrent()) setSummaryLoading(false);
    }
  }, [membership, day, summaryMonth, financeParams, financeScope]);

  const loadDetails = useCallback(
    async (memberId?: string) => {
      if (summaryScope.current !== financeScope) return;
      if (!membership) return;
      const isCurrent = detailRequests.begin();
      const params = financeParams();
      if (memberId) params.set("membershipIds", memberId);
      // The dialog's fields only: a month of full records is too large for the Worker's free CPU limit.
      params.set("view", "compact");
      try {
        const result = await apiRequest<FinanceCompactDetailsResponse>(
          `/stores/${membership.store.id}/finance/details?${params}`,
        );
        if (isCurrent()) setDetails(result);
      } catch (caught) {
        if (isCurrent()) throw caught;
      }
    },
    [membership, financeParams, financeScope],
  );

  async function loadClosingPreview() {
    if (canManage) await manager.refresh();
    else await personal.refresh();
  }

  // Closing actions and explicit re-checks also re-read the delivery queue; cash and record edits do not change it.
  async function loadClosing() {
    if (canManage) await Promise.all([manager.refresh(), refreshDeliveries()]);
    else await personal.refresh();
  }

  useEffect(() => {
    if (closingPath && canManage) void refreshDeliveries();
    setCashConfirmScope(null);
  }, [closingPath, canManage, refreshDeliveries]);

  const queueClosingDeliveries = useCallback(async () => {
    if (!membership || !cashDate || dayScope.current !== currentDayScope) return;
    const result = await apiRequest<{ queuedCount: number; skippedCount: number }>(
      `/stores/${membership.store.id}/closings/${cashDate}/deliveries/batch`,
      { method: "POST", idempotent: true },
    );
    await refreshDeliveries();
    if (dayScope.current === currentDayScope)
      setNotice(
        `已排队 ${result.queuedCount} 位员工${result.skippedCount ? `，跳过 ${result.skippedCount} 位` : ""}`,
      );
  }, [membership, cashDate, refreshDeliveries, currentDayScope]);

  const cancelClosingDelivery = useCallback(
    async (delivery: ClosingDeliveryItem) => {
      if (!membership || !cashDate || dayScope.current !== currentDayScope) return;
      await apiRequest(
        `/stores/${membership.store.id}/closings/${cashDate}/deliveries/${delivery.id}`,
        { method: "DELETE" },
      );
      if (dayScope.current === currentDayScope) setNotice("已取消发送");
      await refreshDeliveries();
    },
    [membership, cashDate, refreshDeliveries, currentDayScope],
  );

  // Reports stay stable while reading; operational tabs still synchronize live.
  const isReport = tab === "summary" || tab === "analytics";
  // Every tab's reads above start themselves, so subscribing does not queue a duplicate client-side resync.
  const realtimeState = useStoreRealtime(
    isReport ? undefined : membership?.store.id,
    async (change) => {
      // Deliveries, share links, join requests, work-bot bindings, lost customers and expenses feed none of these views;
      // the delivery queue has its own listener.
      if (isBoardIndependentChange(change)) return;
      const workOnly = isWorkRecordChange(change);
      const cashAffected =
        !workOnly ||
        change.changes.some(
          (item) => !item.businessDate || item.businessDate.slice(0, 10) === cashDate,
        );
      await Promise.all([
        ...(tab === "closing" && cashAffected
          ? [loadCash(), closingDeliveriesUnaffected(change) ? loadClosingPreview() : loadClosing()]
          : []),
        // Historical record edits also affect payroll's history-changed indicator.
        ...(tab === "payroll" ? [loadPayroll()] : []),
        // The gift-card ledger lists usage from confirmed work records, so a record payment (often a single coalesced
        // work_record frame) changes it too.
        ...(tab === "giftCards" ? [loadGiftCards()] : []),
      ]);
    },
    { initialRead: false },
  );
  const summaryDeliveries = useEmployeeSummaryDeliveries(
    membership?.store.id,
    tab === "summary" && canManage,
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const requestedStore = new URL(window.location.href).searchParams.get("store");
        // Page switches are full loads: start the previous page's store reads together with /me. They are used only
        // when /me selects the same store and role; otherwise they are discarded (errors included) and read again.
        const hint = readStoreBootHint(
          requestedStore || browserStorage.getItem("massage_note_store_id"),
        );
        const speculative = hint ? startFinanceBootReads(hint.storeId, hint.role) : null;
        const profile = await apiRequest<MeResponse>("/me");
        const selected =
          profile.memberships.find((item) => item.store.id === requestedStore) ??
          profile.memberships.find(
            (item) => item.store.id === browserStorage.getItem("massage_note_store_id"),
          ) ??
          profile.memberships[0];
        if (!active) return;
        saveStoreBootHint(selected);
        if (!selected) {
          window.location.replace(appHref("/"));
          return;
        }
        setMe(profile);
        setMembership(selected);
        // The business day and the manager's members/catalog/store are independent: read them together.
        const reads =
          speculative && bootHintMatches(hint, selected)
            ? speculative
            : startFinanceBootReads(selected.store.id, selected.role);
        const current = await reads.current;
        if (!active) return;
        setDay(current);
        setSummaryMonth(current.businessDate.slice(0, 7));
        const requestedTab = new URL(window.location.href).searchParams.get("tab");
        setTab(resolveFinanceTab(requestedTab, selected.role));
        const requestedDate = new URL(window.location.href).searchParams.get("date");
        setCashDate(
          requestedDate &&
            /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) &&
            requestedDate <= current.businessDate
            ? requestedDate
            : current.businessDate,
        );
        if (reads.manager) {
          const [nextMembers, nextCatalog, nextStoreDetails] = await reads.manager;
          if (!active) return;
          setMembers(nextMembers);
          setCatalog(nextCatalog);
          setStoreDetails(nextStoreDetails);
        } else {
          setMembers([
            {
              id: selected.id,
              role: selected.role,
              displayName: selected.displayName,
              isServiceProvider: selected.isServiceProvider,
              employmentType: null,
              status: "ACTIVE",
              version: 1,
              defaultCommissionBps: null,
              closingDeliveryEnabled: false,
              closingDeliveryPhoneE164: null,
              closingImageLocale: null,
              deletedAt: null,
            },
          ]);
        }
      } catch (caught) {
        if (!active) return;
        if ((caught as { status?: number }).status === 401) {
          window.location.replace(appHref("/login"));
          return;
        }
        setError(errorMessage(caught));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (tab !== "summary") {
      setSummary(null);
      setDetails(null);
      setSummaryGeneration(0);
      return;
    }
    if (!membership || !summaryMonth) return;
    void loadSummary().catch((caught) => setError(errorMessage(caught)));
  }, [tab, membership, summaryMonth, loadSummary]);

  useEffect(() => {
    if (!details && !editingRecord) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDetails(null);
        setEditingRecord(null);
      }
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [details, editingRecord]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function mutateCash(action: () => Promise<void>) {
    try {
      await action();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        await Promise.allSettled([loadCash(), loadClosingPreview()]);
      }
      throw caught;
    }
    await Promise.all([loadCash(), loadClosingPreview()]);
  }

  async function closeBusinessDay(mode: "normal" | "cash" | "force") {
    if (!membership) return;
    const path = `/stores/${membership.store.id}/closings/${cashDate}`;
    let body: { force: boolean; forceReason?: string; confirmUnsettledCash?: true } = {
      force: false,
    };
    if (mode === "force") {
      const reason = (
        await decision.prompt("强制日结会保留全部异常快照，请填写原因", {
          action: "强制日结",
          required: true,
          danger: true,
        })
      )?.trim();
      if (!reason || dayScope.current !== currentDayScope) return;
      body = { force: true, forceReason: reason };
    } else if (mode === "cash") {
      body = { force: false, confirmUnsettledCash: true };
    }
    try {
      await apiRequest(path, { method: "POST", idempotent: true, body });
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        caught.code === "CLOSING_UNSETTLED_CASH_REQUIRE_CONFIRMATION"
      ) {
        await loadClosing();
        if (dayScope.current === currentDayScope) setCashConfirmScope(currentDayScope);
        return;
      }
      if (caught instanceof ApiError && caught.code === "CLOSING_WARNINGS_REQUIRE_FORCE")
        await loadClosing();
      throw caught;
    }
    if (dayScope.current === currentDayScope) setNotice("已完成日结");
    await loadClosing();
  }

  async function toggleCash(row: CashSettlementRow) {
    if (!membership) return;
    const settled = isDailyCashSettled(row.status, row.payout);
    const reason = settled
      ? (
          await decision.prompt("请填写取消结清原因", { action: "取消交接", required: true })
        )?.trim()
      : undefined;
    if ((settled && !reason) || dayScope.current !== currentDayScope) return;
    await mutateCash(async () => {
      await apiRequest(
        `/stores/${membership.store.id}/cash-settlements/${cashDate}/${row.membershipId}/${settled ? "reopen" : "settle"}`,
        {
          method: "POST",
          idempotent: true,
          body: settled
            ? { version: row.version, reason }
            : {
                version: row.version,
                dailySettlementEnabled: row.dailySettlementEnabled ?? false,
                payoutRevision: row.payout?.revision,
              },
        },
      );
      if (dayScope.current === currentDayScope)
        setNotice(settled ? "已撤销现金交接" : "现金交接已确认");
    });
  }

  function openWarningRecord(recordId: string) {
    void run(async () => {
      const record = await apiRequest<WorkRecord>(
        `/stores/${membership!.store.id}/work-records/${recordId}`,
      );
      if (dayScope.current === currentDayScope) setEditingRecord(record);
    });
  }

  if (loading || !membership || !me || !day) {
    if (!loading)
      return (
        <main className="center-page">
          <section className="error-card">
            <h1>暂时无法读取财务数据</h1>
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
          <strong>正在加载财务数据…</strong>
        </div>
      </main>
    );
  }

  function readStatus(failed: boolean, retry: () => Promise<void>) {
    if (!failed)
      return (
        <div className="loading-card" role="status">
          <span className="spinner" />
          <strong>{t("正在加载财务数据…")}</strong>
        </div>
      );
    return (
      <div className="finance-read-error" role="alert">
        <span>
          {t(navigator.onLine === false ? "网络已断开，请联网后重试" : "暂时无法读取财务数据")}
        </span>
        <button
          className="secondary-action compact"
          type="button"
          disabled={busy}
          onClick={() => void run(retry)}
        >
          {t("重新加载")}
        </button>
      </div>
    );
  }

  const financeTabs = financeNavigationTabs(membership.role);
  const closingHasBlockingWarnings = closing
    ? hasBlockingClosingWarnings(
        closing.warnings.filter((warning) => warning.code !== "CASH_UNSETTLED"),
      )
    : false;
  const closingHasUnsettledCash = closing ? hasUnsettledClosingCash(closing.warnings) : false;
  const ownerMember = members.find((member) => member.id === storeDetails?.ownerMembershipId);
  const ownerPhone = ownerMember?.user?.phoneE164 ?? ownerMember?.closingDeliveryPhoneE164 ?? "";

  return (
    <Workspace
      className={`app-shell finance-shell${tab === "payroll" ? " finance-shell--payroll" : ""}`}
      navigation={{
        active: "finance",
        storeId: membership.store.id,
        role: membership.role,
        activeTab: tab,
        onTabChange: selectTab,
        assistant: (
          <FloatingAiAssistant
            key={`finance-ai-${membership.store.id}`}
            storeId={membership.store.id}
            timezone={membership.store.timezone}
            type="finance"
          />
        ),
      }}
    >
      <header className="topbar">
        <div>
          <p className="eyebrow">{membership.store.name}</p>
          <h1>{financeTabs.find(([value]) => value === tab)?.[1]}</h1>
          {!isReport && (
            <p className="business-date">
              <span className={`sync-status ${realtimeState === "网络已断开" ? "offline" : ""}`}>
                {realtimeState}
              </span>
            </p>
          )}
        </div>
        <a className="store-switcher header-link" href={appHref("/")}>
          返回今日记工
        </a>
      </header>

      <nav ref={tabIndicator} className="section-tabs" aria-label="财务页面">
        {financeTabs.map(([value, label]) => (
          <button
            key={value}
            className={tab === value ? "active" : ""}
            type="button"
            aria-pressed={tab === value}
            onClick={() => selectTab(value)}
          >
            {label}
          </button>
        ))}
      </nav>
      {notice && (
        <p className="success-banner" role="status">
          ✓ {t(notice)}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {tab === "expenses" && canManage && (
        <ExpensesPanel
          key={membership.store.id}
          storeId={membership.store.id}
          today={day.businessDate}
        />
      )}
      {tab === "analytics" && canManage && (
        <AnalyticsPanel
          key={membership.store.id}
          storeId={membership.store.id}
          today={day.businessDate}
        />
      )}

      {tab === "summary" && summaryMonth && (
        <MonthlySummaryDashboard
          storeId={membership.store.id}
          today={day.businessDate}
          month={summaryMonth}
          highlightFilter={summaryHighlightFilter}
          summary={summary}
          requestGeneration={summaryGeneration}
          loading={summaryLoading}
          failed={summaryFailed}
          busy={busy}
          canViewStoreTrend={canManage}
          onMonthChange={(month) => {
            setSummaryMonth(month);
            setDetails(null);
          }}
          onRetry={() => void run(loadSummary)}
          onQuery={(filter) => {
            if (filter === summaryHighlightFilter) void run(loadSummary);
            else {
              setSummaryHighlightFilter(filter);
              setDetails(null);
            }
          }}
          onViewDetails={(title) =>
            void run(async () => {
              setDetailsTitle(title);
              setDetails(null);
              await loadDetails();
            })
          }
        >
          {summary && (
            <EmployeeSubtotalSection
              storeId={membership.store.id}
              summary={summary}
              deliveries={summaryDeliveries.deliveries}
              loadDeliveries={summaryDeliveries.loadDeliveries}
              ownerPhone={ownerPhone}
              canSend={canManage}
              busy={busy}
              run={run}
              onViewDetails={(selectedMembershipId, label) =>
                void run(async () => {
                  setDetailsTitle(label);
                  setDetails(null);
                  await loadDetails(selectedMembershipId);
                })
              }
            />
          )}
        </MonthlySummaryDashboard>
      )}

      {tab === "closing" && canManage && (
        <section className="finance-section" data-motion-content>
          <div className="date-toolbar">
            <div className="business-date-field">
              <span>营业日</span>
              <BusinessDatePicker
                storeId={membership.store.id}
                value={cashDate}
                max={day.businessDate}
                ariaLabel="选择日结营业日"
                onChange={setCashDate}
              />
            </div>
            <button
              className="secondary-action"
              type="button"
              disabled={busy}
              onClick={(event) =>
                void withButtonMotion(event.currentTarget, () =>
                  run(async () => {
                    await Promise.all([loadClosing(), loadCash()]);
                  }),
                )
              }
            >
              重新检查
            </button>
          </div>
          {closing?.storeId === membership.store.id && closing.businessDate === cashDate ? (
            <>
              <div className={`closing-status ${closing.hasWarnings ? "warning" : "ready"}`}>
                <div
                  key={`${closing.isClosed}:${closing.warningCount}:${closing.activeClosing?.cycleNo}`}
                  data-motion-change
                >
                  <span>
                    {closing.isClosed
                      ? "已日结"
                      : closingHasBlockingWarnings
                        ? "发现日结异常"
                        : closingHasUnsettledCash
                          ? "员工现金尚未结清"
                          : "可以正常日结"}
                  </span>
                  <strong>
                    {closing.isClosed
                      ? `第 ${closing.activeClosing?.cycleNo ?? 0} 次日结`
                      : closing.hasWarnings
                        ? `${closing.warningCount} 项提醒`
                        : "检查通过"}
                  </strong>
                </div>
                {closing.isClosed ? (
                  <button
                    className="secondary-action"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        if (!closing.activeClosing) return;
                        await apiRequest(
                          `/stores/${membership.store.id}/closings/${cashDate}/cancel`,
                          {
                            method: "POST",
                            idempotent: true,
                            body: { version: closing.activeClosing.version },
                          },
                        );
                        if (dayScope.current === currentDayScope)
                          setNotice("已取消日结，可以继续修改记工");
                        await Promise.all([loadClosing(), loadCash()]);
                      })
                    }
                  >
                    取消日结
                  </button>
                ) : (
                  <div className="closing-actions">
                    {closingHasBlockingWarnings && (
                      <button className="primary-action" type="button" disabled>
                        确认日结
                      </button>
                    )}
                    <CashClosingConfirm
                      className={closingHasBlockingWarnings ? "danger-button" : "primary-action"}
                      type="button"
                      disabled={busy}
                      open={closingHasUnsettledCash && cashConfirmScope === currentDayScope}
                      onDismiss={() => setCashConfirmScope(null)}
                      onConfirm={() => {
                        setCashConfirmScope(null);
                        void run(() =>
                          closeBusinessDay(closingHasBlockingWarnings ? "force" : "cash"),
                        );
                      }}
                      onClick={() => {
                        if (closingHasUnsettledCash) setCashConfirmScope(currentDayScope);
                        else
                          void run(() =>
                            closeBusinessDay(closingHasBlockingWarnings ? "force" : "normal"),
                          );
                      }}
                    >
                      {closingHasBlockingWarnings ? "强制日结" : "确认日结"}
                    </CashClosingConfirm>
                  </div>
                )}
              </div>
              {closing.warnings.length > 0 && (
                <div className="warning-list" data-motion-content>
                  {closing.warnings.map((warning) => (
                    <article key={warning.code}>
                      <div className="warning-list__heading">
                        <strong>{warning.labelZh}</strong>
                        <span>
                          {warning.count}{" "}
                          <span>{warning.code === "CASH_UNSETTLED" ? "位员工" : "条记录"}</span>
                        </span>
                      </div>
                      {warning.blocking === false && (
                        <p className="warning-list__notice">仅提醒，不影响正常日结</p>
                      )}
                      {warning.recordIds.length > 0 && (
                        <div className="warning-record-links">
                          {warning.recordIds.map((recordId, index) => (
                            <button
                              className="secondary-action compact"
                              key={recordId}
                              type="button"
                              disabled={busy}
                              onClick={() => openWarningRecord(recordId)}
                              aria-label={`查看${warning.labelZh}第 ${index + 1} 单`}
                            >
                              查看第 {index + 1} 单
                            </button>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
              <ClosingWorkspace
                delivery={
                  <section className="closing-delivery-panel">
                    <div>
                      <strong>员工个人日结短信</strong>
                      {!closing.isClosed ? (
                        <p>日结前可逐人发送。</p>
                      ) : (
                        closingDeliveries?.batchBlockedReason && (
                          <p>{closingDeliveries.batchBlockedReason}</p>
                        )
                      )}
                    </div>
                    {closing.isClosed && (
                      <button
                        className="primary-action"
                        type="button"
                        disabled={busy || !closingDeliveries?.batchAllowed}
                        onClick={() => run(queueClosingDeliveries)}
                      >
                        {closingDeliveries?.batchAllowed === false
                          ? "仅可逐人补发"
                          : "发送员工小结"}
                      </button>
                    )}
                    {deliveriesFailed && (
                      <button
                        className="secondary-action compact"
                        type="button"
                        onClick={() => void refreshDeliveries()}
                      >
                        重新加载短信队列
                      </button>
                    )}
                    {closingDeliveries && (
                      <ClosingDeliveryQueue
                        value={closingDeliveries}
                        busy={busy}
                        onCancel={(delivery) => void run(() => cancelClosingDelivery(delivery))}
                      />
                    )}
                  </section>
                }
              >
                <h2 className="table-title">全店日结合计</h2>
                <div className="finance-cards closing-totals">
                  <article>
                    <span>全部项目数量</span>
                    <strong>{closing.storeTotals.itemCount} 项</strong>
                    <small>
                      {closing.storeTotals.recordCount} 条记工 ·{" "}
                      {closing.storeTotals.giftCardSaleCount} 张礼物卡
                    </small>
                  </article>
                  <article>
                    <span>全店大费基数</span>
                    <strong>{money(closing.storeTotals.grossFeeBaseCents)}</strong>
                  </article>
                  <article>
                    <span>全店折扣总额</span>
                    <strong>{money(closing.storeTotals.discountTotalCents)}</strong>
                  </article>
                  <article className="balance-card">
                    <span>全店折后大费业绩</span>
                    <strong>{money(closing.storeTotals.discountedFeePerformanceCents)}</strong>
                  </article>
                  <article>
                    <span>全店小费总额</span>
                    <strong>{money(closing.storeTotals.totalTipCents)}</strong>
                  </article>
                  <article>
                    <span>全店客人总付款</span>
                    <strong>{money(closing.storeTotals.customerTotalPaidCents)}</strong>
                    <small>含服务、小费和礼物卡销售实收</small>
                  </article>
                  <article>
                    <span>礼物卡销售收入</span>
                    <strong>{money(closing.storeTotals.giftCardSalesAmountCents)}</strong>
                    <small>
                      {closing.storeTotals.giftCardSaleCount} 张 · 现金{" "}
                      {money(closing.storeTotals.giftCardSaleCashCents)} · 刷卡{" "}
                      {money(closing.storeTotals.giftCardSaleCardCents)}
                    </small>
                  </article>
                  <article>
                    <span>礼物卡核销支出</span>
                    <strong>{money(closing.storeTotals.giftCardRedemptionCents)}</strong>
                    <small>礼物卡大费＋礼物卡小费</small>
                  </article>
                  <article className="balance-card">
                    <span>店铺收入</span>
                    <strong>{money(closing.storeTotals.storeIncomeCents)}</strong>
                    <small>卖卡记收入，核销记支出</small>
                  </article>
                </div>
                <ClosingEmployeeTable
                  key={`${membership.store.id}-${cashDate}`}
                  employees={closing.employees}
                  cashRows={cashData?.rows ?? null}
                  busy={busy}
                  cashLoadFailed={cashLoadFailed}
                  onReloadCash={() => void run(loadCash)}
                  onSettleAll={() =>
                    void run(() =>
                      mutateCash(async () => {
                        if (!cashData) return;
                        await apiRequest(
                          `/stores/${membership.store.id}/cash-settlements/${cashDate}/settle-all`,
                          {
                            method: "POST",
                            idempotent: true,
                            body: {
                              settlements: cashData.rows.map((row) => ({
                                membershipId: row.membershipId,
                                version: row.version,
                                dailySettlementEnabled: row.dailySettlementEnabled ?? false,
                                payoutRevision: row.payout?.revision,
                              })),
                            },
                          },
                        );
                        if (dayScope.current === currentDayScope) setNotice("全部现金交接已确认");
                      }),
                    )
                  }
                  onToggleCash={(row) => void run(() => toggleCash(row))}
                />
              </ClosingWorkspace>
            </>
          ) : (
            readStatus(manager.failed, loadClosing)
          )}
        </section>
      )}

      {tab === "closing" && !canManage && (
        <section className="finance-section employee-closing-finance-section" data-motion-content>
          <div className="date-toolbar">
            <div className="business-date-field">
              <span>营业日</span>
              <BusinessDatePicker
                storeId={membership.store.id}
                value={cashDate}
                max={day.businessDate}
                ariaLabel="选择日结营业日"
                onChange={setCashDate}
              />
            </div>
            <button
              className="secondary-action"
              type="button"
              disabled={busy}
              onClick={(event) =>
                void withButtonMotion(event.currentTarget, () =>
                  run(async () => {
                    await Promise.all([loadClosing(), loadCash()]);
                  }),
                )
              }
            >
              重新加载
            </button>
          </div>
          <section className="personal-cash-settlement">
            <h2 className="table-title">现金结算</h2>
            {cashData ? (
              cashData.rows
                .filter((row) => row.membershipId === membership.id)
                .map((row) => (
                  <div key={row.membershipId}>
                    <p>
                      <CashSettlementStatus row={row} />
                    </p>
                    <dl className="personal-cash-amounts">
                      <div>
                        <dt>应交店铺现金</dt>
                        <dd>{money(row.cashToSubmitToStoreCents)}</dd>
                      </div>
                      <div>
                        <dt>员工留存现金</dt>
                        <dd>{money(row.cashRetainedCents)}</dd>
                      </div>
                    </dl>
                    <CashSettlementDetails row={row} />
                  </div>
                ))
            ) : (
              <p className="field-help">
                {cashLoadFailed ? "现金结算暂不可用" : "正在加载现金结算…"}
                {cashLoadFailed && (
                  <button
                    className="secondary-action compact"
                    type="button"
                    disabled={busy}
                    onClick={() => void run(loadCash)}
                  >
                    重新加载现金
                  </button>
                )}
              </p>
            )}
            {cashData?.rows.length === 0 && (
              <p className="empty-state">当日没有记工，无需现金结算。</p>
            )}
          </section>
          {myClosing?.storeId === membership.store.id && myClosing.businessDate === cashDate ? (
            <EmployeeClosingSummary
              key={`${myClosing.businessDate}-${myClosing.employee.membershipId}`}
              preview={myClosing}
            />
          ) : (
            readStatus(personal.failed, loadClosing)
          )}
        </section>
      )}

      {tab === "giftCards" && canManage && !giftCards && readStatus(giftCardsFailed, loadGiftCards)}
      {tab === "giftCards" && canManage && giftCards && <GiftCardLedger ledger={giftCards} />}

      {tab === "payroll" && (!payroll || payrollFailed) && readStatus(payrollFailed, loadPayroll)}
      {tab === "payroll" && payroll && (
        <PayrollPanel
          storeId={membership.store.id}
          businessDate={day.businessDate}
          canManage={canManage}
          members={members}
          settlements={payroll}
          busy={busy || payrollFailed}
          run={run}
          reload={async (message) => {
            setNotice(message ?? "工资结算已保存");
            await loadPayroll();
          }}
          configuredPayout={
            !!storeDetails?.payrollPayoutSettings &&
            Object.values(storeDetails.payrollPayoutSettings.rules).some(Boolean)
          }
        />
      )}

      {details && (
        <FinanceDetailsDialog
          details={details}
          title={detailsTitle}
          onClose={() => setDetails(null)}
        />
      )}
      {editingRecord && catalog && storeDetails && (
        <RecordEditor
          storeId={membership.store.id}
          timezone={editingRecord.storeTimezoneSnapshot}
          businessDate={dateOnly(editingRecord.businessDate)}
          autoDiscountSettings={storeDetails}
          excludeHighlightedFromDispatch={storeDetails.excludeHighlightedFromDispatch}
          record={editingRecord}
          catalog={catalog}
          members={members}
          canManage={canManage}
          isClosed={closing?.isClosed ?? true}
          onClose={() => setEditingRecord(null)}
          onSaved={() => setNotice("记工修改已保存")}
          onDeleted={() => setNotice("记工已删除")}
          onChanged={async () => {
            await Promise.all([loadCash(), loadClosingPreview()]);
          }}
        />
      )}
    </Workspace>
  );
}

function ClosingWorkspace({ delivery, children }: { delivery: ReactNode; children: ReactNode }) {
  return (
    <div className="closing-workspace">
      <div className="closing-review">{children}</div>
      <div className="closing-delivery">{delivery}</div>
    </div>
  );
}

function PayrollPanel({
  storeId,
  businessDate,
  canManage,
  members,
  settlements,
  busy,
  run,
  reload,
  configuredPayout,
}: {
  storeId: string;
  businessDate: string;
  canManage: boolean;
  members: StoreMember[];
  settlements: PayrollSettlement[];
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  reload: (message?: string) => Promise<void>;
  configuredPayout: boolean;
}) {
  const decision = useDecision();
  const [editing, setEditing] = useState<PayrollSettlement | null>(null);
  return (
    <section className="finance-section payroll-page" data-motion-content>
      {canManage && (
        <EmployeeSettlementPanel
          key={`${storeId}:${configuredPayout}`}
          storeId={storeId}
          businessDate={businessDate}
          members={members}
          settlements={settlements}
          busy={busy}
          run={run}
          onSettled={reload}
          configuredPayout={configuredPayout}
        />
      )}
      <section className="payroll-ledger-panel" aria-label="工资结算账本">
        <header className="payroll-ledger-heading">
          <h2>工资结算账本</h2>
        </header>
        {canManage && (
          <details className="finance-metric-group finance-metric-disclosure payroll-entry">
            <summary>
              <strong>登记已付工资</strong>
              <span>展开填写</span>
            </summary>
            <PayrollEntryForm
              storeId={storeId}
              businessDate={businessDate}
              members={members}
              busy={busy}
              run={run}
              onSaved={reload}
            />
          </details>
        )}
        <PayrollLedger
          settlements={settlements}
          canManage={canManage}
          busy={busy}
          onEdit={setEditing}
          onRestore={(item) =>
            void run(async () => {
              await apiRequest(`/stores/${storeId}/payroll-settlements/${item.id}/restore`, {
                method: "POST",
                idempotent: true,
                body: { version: item.version },
              });
              await reload("工资结算已恢复");
            })
          }
          onDelete={(item) =>
            void run(async () => {
              if (
                !(await decision.confirm("确认删除这条工资结算吗？余额会立即重新计算。", {
                  action: "删除",
                  danger: true,
                }))
              )
                return;
              await apiRequest(`/stores/${storeId}/payroll-settlements/${item.id}`, {
                method: "DELETE",
                idempotent: true,
                body: { version: item.version },
              });
              await reload("工资结算已删除");
            })
          }
        />
      </section>
      {editing && (
        <div className="modal-backdrop" role="presentation">
          <PayrollEntryForm
            key={editing.id}
            storeId={storeId}
            businessDate={businessDate}
            members={members}
            settlement={editing}
            busy={busy}
            close={() => setEditing(null)}
            run={run}
            onSaved={reload}
          />
        </div>
      )}
    </section>
  );
}
