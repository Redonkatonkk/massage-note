"use client";

import { NumericInput } from "./numeric-input";

import { appHref } from "../lib/demo-mode";

import { useAutoDismissState } from "./use-auto-dismiss-state";

import { WorkRecordSaveProvider, useWorkRecordSaveManager, useWorkRecordSaveTasks } from "./work-record-save-provider";
import { createRefreshQueue } from "../lib/refresh-queue";
import { browserStorage } from "../lib/browser-storage";
import { createBusinessDateCalendarCache } from "../lib/business-date-calendar-cache";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { apiRequest, errorMessage } from "../lib/api";
import { deduplicateMembershipRows } from "../lib/board";
import type {
  BoardResponse,
  CatalogResponse,
  CurrentBusinessDay,
  MeResponse,
  MembershipSummary,
  StoreDetails,
  StoreMember,
} from "../lib/types";
import { TodayBoard } from "./today-board";
import { useStoreRealtime } from "../lib/realtime";
import { boardRefreshScope } from "../lib/realtime-scope";
import { Workspace } from "./app-nav";
import { FloatingAiAssistant } from "./floating-ai-assistant";
import { BusinessDatePicker } from "./business-date-picker";
import { StoreAccessForm, type StoreAccessMode } from "./store-access-form";

const wideWorkLayoutQuery = "(min-width: 1200px)";
function subscribeWideWorkLayout(onChange: () => void) {
  const media = window.matchMedia(wideWorkLayoutQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
function wideWorkLayoutSnapshot() {
  return window.matchMedia(wideWorkLayoutQuery).matches;
}
function serverWorkLayoutSnapshot() { return false; }

function chineseDate(value: string): string {
  const [year, month, day] = value.split("-");
  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
}

function employeeBoardMembers(board: BoardResponse): StoreMember[] {
  return board.rows.map(row => ({ ...row.membership, version: 1, defaultCommissionBps: null, closingDeliveryEnabled: false, closingDeliveryPhoneE164: null, closingImageLocale: null, deletedAt: null }));
}

function deduplicateBoardRows(board: BoardResponse): BoardResponse {
  return {
    ...board,
    rows: deduplicateMembershipRows(board.rows),
  };
}

function LoadingPage({ message = "正在加载记工表…" }: { message?: string }) {
  return <main className="center-page"><LoadingStatus message={message} /></main>;
}

function LoadingStatus({ message }: { message: string }) {
  return <div className="loading-card" role="status"><span className="spinner" aria-hidden="true" /><strong>{message}</strong></div>;
}

function ProfileSetup({ onDone }: { onDone: () => Promise<void> }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");
  return (
    <main className="center-page">
      <form className="setup-card" onSubmit={(event) => {
        event.preventDefault();
        setBusy(true); setError("");
        apiRequest("/me/profile", { method: "PATCH", body: { firstName, lastName } })
          .then(onDone).catch((caught) => setError(errorMessage(caught))).finally(() => setBusy(false));
      }}>
        <p className="eyebrow">首次使用</p><h1>先填写你的姓名</h1>
        <p className="field-help">姓名用于创建店铺、加入申请和审计记录。店内显示名之后可单独修改。</p>
        <div className="editor-grid">
          <label className="field-label">名<input autoComplete="given-name" required maxLength={50} value={firstName} onChange={(event) => setFirstName(event.target.value)} /></label>
          <label className="field-label">姓<input autoComplete="family-name" required maxLength={50} value={lastName} onChange={(event) => setLastName(event.target.value)} /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-action" type="submit" disabled={busy}>{busy ? "正在保存…" : "保存并继续"}</button>
      </form>
    </main>
  );
}

function StoreSetup({ me, onDone }: { me: MeResponse; onDone: (storeId?: string) => Promise<void> }) {
  const [mode, setMode] = useState<StoreAccessMode | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <main className="center-page">
      <section className="setup-card">
        {submitted ? <>
          <h1>加入申请已提交</h1>
          <p className="field-help">店主或经理批准后，可检查审批结果来更新店铺列表。</p>
          <button className="secondary-action" type="button" disabled={busy} onClick={() => {
            setBusy(true);
            void onDone().finally(() => setBusy(false));
          }}>{busy ? "正在检查…" : "检查审批结果"}</button>
        </> : mode ? <>
          <div className="modal-heading">
            <h1>{mode === "create" ? "创建新店" : "加入已有店铺"}</h1>
            <button className="close-button" type="button" disabled={busy} onClick={() => setMode(null)}>返回</button>
          </div>
          <StoreAccessForm key={mode} mode={mode} firstName={me.firstName?.trim() ?? ""}
            onBusyChange={setBusy} onGranted={store => onDone(store.id)} onPending={() => setSubmitted(true)} />
        </> : <>
          <h1>创建或加入店铺</h1>
          <div className="choice-grid" data-motion-content>
            <button type="button" onClick={() => setMode("create")}><strong>创建新店</strong><span>设置项目、提成和营业日</span></button>
            <button type="button" onClick={() => setMode("join")}><strong>加入已有店铺</strong><span>使用 6 位店铺代码</span></button>
          </div>
        </>}
      </section>
    </main>
  );
}

function CatalogSetup({ membership, onDone, storeSwitcher }: { membership: MembershipSummary; onDone: () => Promise<void>; storeSwitcher: ReactNode }) {
  const [services, setServices] = useState([{ key: crypto.randomUUID(), fullName: "", shortName: "", priceOptions: [{ key: crypto.randomUUID(), duration: "60", price: "" }], commission: "" }]);
  const [addons, setAddons] = useState<Array<{ key: string; name: string; shortName: string; duration: string; amount: string; commission: string }>>([]);
  const [discounts, setDiscounts] = useState<Array<{ key: string; name: string; shortName: string; amount: string; percentage: boolean }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");
  const updateServicePrice = (serviceKey: string, optionKey: string, changes: { duration?: string; price?: string }) => {
    setServices((current) => current.map((service) => service.key === serviceKey ? {
      ...service,
      priceOptions: service.priceOptions.map((option) => option.key === optionKey ? { ...option, ...changes } : option),
    } : service));
  };
  if (membership.role === "EMPLOYEE") {
    return <Workspace className="center-page center-page--with-nav" navigation={{ active: "today", storeId: membership.store.id, role: membership.role }}><section className="setup-card"><div className="today-heading"><h1>项目尚未设置</h1>{storeSwitcher}</div><p className="field-help">请联系店长或经理完成主要项目设置后再开始记工。</p><button className="secondary-action" onClick={() => onDone()} type="button">重新检查</button></section></Workspace>;
  }
  return (
    <Workspace className="center-page center-page--with-nav" navigation={{ active: "today", storeId: membership.store.id, role: membership.role }}>
      <form className="setup-card setup-card--wide" onSubmit={(event) => {
        event.preventDefault(); setBusy(true); setError("");
        try {
          const amount = (value: string, label: string) => { if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim())) throw new Error(`${label}必须是非负金额，最多两位小数`); return Math.round(Number(value) * 100); };
          const commission = (value: string, label: string) => { if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim()) || Number(value) > 100) throw new Error(`${label}必须在 0% 到 100% 之间`); return Math.round(Number(value) * 100); };
          const serviceItems = services.map((item) => ({
            fullName: item.fullName.trim(), shortName: item.shortName.trim(), priceOptions: item.priceOptions.map((option) => ({ durationMinutes: Number(option.duration), priceCents: amount(option.price, `主要项目“${item.fullName}”${option.duration} 分钟价格`) })),
            ...(item.commission.trim() ? { defaultCommissionBps: commission(item.commission, `主要项目“${item.fullName}”提成`) } : {}),
          }));
          const addonItems = addons.map((item) => ({ name: item.name.trim(), shortName: item.shortName.trim(), amountCents: amount(item.amount, `额外项目“${item.name}”金额`), durationMinutes: item.duration.trim() ? Number(item.duration) : null, ...(item.commission.trim() ? { defaultCommissionBps: commission(item.commission, `额外项目“${item.name}”提成`) } : {}) }));
          const discountItems = discounts.map((item) => ({ name: item.name.trim(), shortName: item.shortName.trim(), amountCents: item.percentage ? 0 : amount(item.amount, `折扣“${item.name}”金额`), ...(item.percentage ? { rateBps: commission(item.amount, `折扣“${item.name}”比例`) } : {}) }));
          apiRequest(`/stores/${membership.store.id}/catalog/setup`, { method: "POST", idempotent: true, body: { serviceItems, addonItems, discountItems } }).then(onDone).catch((caught) => setError(errorMessage(caught))).finally(() => setBusy(false));
        } catch (caught) { setError(errorMessage(caught)); setBusy(false); }
      }}>
        <p className="eyebrow">首次设置</p><div className="today-heading"><h1>设置店铺项目</h1>{storeSwitcher}</div>
        <h2 className="setup-section-title">主要项目</h2>
        <div className="setup-lines">
          {services.map((item, index) => <div className="setup-line setup-line--service" key={item.key}>
            <label>项目全名<input required placeholder="例如：Body Massage" value={item.fullName} onChange={(event) => setServices((current) => current.map((row) => row.key === item.key ? { ...row, fullName: event.target.value } : row))} /></label>
            <label>简称<input required placeholder="Body" maxLength={30} value={item.shortName} onChange={(event) => setServices((current) => current.map((row) => row.key === item.key ? { ...row, shortName: event.target.value } : row))} /></label>
            <div className="setup-price-options"><strong>时长与价格</strong>{item.priceOptions.map((option, optionIndex) => <div className="setup-price-option-row" key={option.key}>
              <label>分钟<NumericInput inputMode="numeric" min="1" max="720" required value={option.duration} onChange={(event) => updateServicePrice(item.key, option.key, { duration: event.target.value })} /></label>
              <label>金额（美元）<NumericInput inputMode="decimal" required value={option.price} onChange={(event) => updateServicePrice(item.key, option.key, { price: event.target.value })} /></label>
              {item.priceOptions.length > 1 && <button className="danger-link" type="button" onClick={() => setServices((current) => current.map((service) => service.key === item.key ? { ...service, priceOptions: service.priceOptions.filter((candidate) => candidate.key !== option.key) } : service))}>移除第 {optionIndex + 1} 个价格</button>}
            </div>)}<button className="secondary-action compact" type="button" onClick={() => setServices((current) => current.map((service) => service.key === item.key ? { ...service, priceOptions: [...service.priceOptions, { key: crypto.randomUUID(), duration: "", price: "" }] } : service))}>＋ 添加时长价格</button></div>
            <label>项目提成（%）<NumericInput inputMode="decimal" placeholder="可留空" value={item.commission} onChange={(event) => setServices((current) => current.map((row) => row.key === item.key ? { ...row, commission: event.target.value } : row))} /></label>
            {services.length > 1 && <button className="danger-link" type="button" onClick={() => setServices((current) => current.filter((row) => row.key !== item.key))}>移除第 {index + 1} 项</button>}
          </div>)}
        </div>
        <button className="secondary-action" type="button" onClick={() => setServices((current) => [...current, { key: crypto.randomUUID(), fullName: "", shortName: "", priceOptions: [{ key: crypto.randomUUID(), duration: "60", price: "" }], commission: "" }])}>＋ 再加一个项目</button>
        <h2 className="setup-section-title">额外项目（可选）</h2>
        <div className="setup-lines">{addons.map((item, index) => <div className="setup-line setup-line--addon" key={item.key}><label>名称<input required placeholder="例如：热石" value={item.name} onChange={(event) => setAddons((current) => current.map((row) => row.key === item.key ? { ...row, name: event.target.value } : row))} /></label><label>简称<input required maxLength={30} value={item.shortName} onChange={(event) => setAddons((current) => current.map((row) => row.key === item.key ? { ...row, shortName: event.target.value } : row))} /></label><label>分钟<NumericInput inputMode="numeric" min="0" max="720" placeholder="可留空" value={item.duration} onChange={(event) => setAddons((current) => current.map((row) => row.key === item.key ? { ...row, duration: event.target.value } : row))} /></label><label>金额（美元）<NumericInput required inputMode="decimal" value={item.amount} onChange={(event) => setAddons((current) => current.map((row) => row.key === item.key ? { ...row, amount: event.target.value } : row))} /></label><label>项目提成（%）<NumericInput inputMode="decimal" placeholder="可留空" value={item.commission} onChange={(event) => setAddons((current) => current.map((row) => row.key === item.key ? { ...row, commission: event.target.value } : row))} /></label><button className="danger-link" type="button" onClick={() => setAddons((current) => current.filter((row) => row.key !== item.key))}>移除第 {index + 1} 项</button></div>)}</div>
        <button className="secondary-action" type="button" onClick={() => setAddons((current) => [...current, { key: crypto.randomUUID(), name: "", shortName: "", duration: "", amount: "", commission: "" }])}>＋ 添加额外项目</button>
        <h2 className="setup-section-title">折扣项目（可选）</h2>
        <div className="setup-lines">{discounts.map((item, index) => <div className="setup-line setup-line--discount" key={item.key}><label>名称<input required placeholder="例如：会员优惠" value={item.name} onChange={(event) => setDiscounts((current) => current.map((row) => row.key === item.key ? { ...row, name: event.target.value } : row))} /></label><label>简称<input required maxLength={30} value={item.shortName} onChange={(event) => setDiscounts((current) => current.map((row) => row.key === item.key ? { ...row, shortName: event.target.value } : row))} /></label><label>类型<select value={item.percentage ? "percentage" : "fixed"} onChange={(event) => setDiscounts((current) => current.map((row) => row.key === item.key ? { ...row, percentage: event.target.value === "percentage" } : row))}><option value="fixed">固定金额</option><option value="percentage">按百分比</option></select></label><label>{item.percentage ? "比例（%）" : "金额（美元）"}<NumericInput required inputMode="decimal" value={item.amount} onChange={(event) => setDiscounts((current) => current.map((row) => row.key === item.key ? { ...row, amount: event.target.value } : row))} /></label><button className="danger-link" type="button" onClick={() => setDiscounts((current) => current.filter((row) => row.key !== item.key))}>移除第 {index + 1} 项</button></div>)}</div>
        <button className="secondary-action" type="button" onClick={() => setDiscounts((current) => [...current, { key: crypto.randomUUID(), name: "", shortName: "", amount: "", percentage: false }])}>＋ 添加折扣项目</button>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-action" type="submit" disabled={busy} data-motion-busy={busy}>{busy ? "正在保存…" : "确认设置并进入今日记工"}</button>
      </form>
    </Workspace>
  );
}

export function MassageNoteApp() {
  return <WorkRecordSaveProvider><MassageNotePage /></WorkRecordSaveProvider>;
}

function MassageNotePage() {
  const saves = useWorkRecordSaveManager()!;
  const saveState = useWorkRecordSaveTasks(saves);
  const wideLayout = useSyncExternalStore(subscribeWideWorkLayout, wideWorkLayoutSnapshot, serverWorkLayoutSnapshot);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [membership, setMembership] = useState<MembershipSummary | null>(null);
  const currentDayRef = useRef("");
  const [currentDay, setCurrentDay] = useState<CurrentBusinessDay | null>(null);
  const [viewDate, setViewDate] = useState("");
  const viewDateRef = useRef("");
  const [initialRecordId, setInitialRecordId] = useState("");
  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [storeDetails, setStoreDetails] = useState<StoreDetails | null>(null);
  const [members, setMembers] = useState<StoreMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useAutoDismissState("");
  const storeLoadGeneration = useRef(0);
  const [calendarCache] = useState(createBusinessDateCalendarCache);
  const [calendarRevision, setCalendarRevision] = useState(0);
  const refreshCalendar = useCallback(() => {
    calendarCache.invalidate();
    setCalendarRevision(current => current + 1);
  }, [calendarCache]);

  const loadMe = useCallback(async (storeId?: string) => {
    try {
      const profile = await apiRequest<MeResponse>("/me");
      setMe(profile);
      if (profile.memberships.length > 0) {
        const params = new URL(window.location.href).searchParams;
        const requestedStore = storeId ?? params.get("store");
        const remembered = browserStorage.getItem("massage_note_store_id");
        const selected = profile.memberships.find((item) => item.store.id === requestedStore) ?? profile.memberships.find((item) => item.store.id === remembered) ?? profile.memberships[0]!;
        const requestedDate = params.get("date");
        if (requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) viewDateRef.current = requestedDate;
        setInitialRecordId(params.get("record") ?? "");
        setMembership(selected);
        browserStorage.setItem("massage_note_store_id", selected.store.id);
      } else setMembership(null);
    } catch (caught) {
      if ((caught as { status?: number }).status === 401) {
        window.location.replace(appHref("/login"));
        return;
      }
      setError(errorMessage(caught));
    } finally { setLoading(false); }
  }, []);

  const fullRefreshPending = useRef(true);
  const lastReadError = useRef<unknown>(null);
  const refreshQueue = useRef<ReturnType<typeof createRefreshQueue> | null>(null);
  const readStore = useCallback(async () => {
    if (!membership) return;
    const generation = ++storeLoadGeneration.current;
    const full = fullRefreshPending.current;
    fullRefreshPending.current = false;
    lastReadError.current = null;
    const selectedMembership = membership;
    setError("");
    try {
      const day = await apiRequest<CurrentBusinessDay>(`/stores/${selectedMembership.store.id}/business-days/current`);
      const requestedDate = !viewDateRef.current || viewDateRef.current === currentDayRef.current
        ? day.businessDate : viewDateRef.current;
      const targetDate = selectedMembership.role === "EMPLOYEE" && requestedDate > day.businessDate
        ? day.businessDate : requestedDate;
      if (!full && targetDate === viewDateRef.current) {
        await apiRequest(`/stores/${selectedMembership.store.id}/boards/${targetDate}/apply-weekly-dispatch`, { method: "POST", idempotent: true, body: {} });
        const nextBoard = await apiRequest<BoardResponse>(`/stores/${selectedMembership.store.id}/boards/${targetDate}`);
        if (generation !== storeLoadGeneration.current) return;
        viewDateRef.current = targetDate;
        setViewDate(targetDate);
        currentDayRef.current = day.businessDate;
        setCurrentDay(day);
        setBoard(deduplicateBoardRows(nextBoard));
        if (selectedMembership.role === "EMPLOYEE") setMembers(employeeBoardMembers(nextBoard));
        return;
      }
      const [nextBoard, nextCatalog, nextStoreDetails, fetchedMembers] = await Promise.all([
        (async () => {
          await apiRequest(`/stores/${selectedMembership.store.id}/boards/${targetDate}/apply-weekly-dispatch`, { method: "POST", idempotent: true, body: {} });
          return apiRequest<BoardResponse>(`/stores/${selectedMembership.store.id}/boards/${targetDate}`);
        })(),
        apiRequest<CatalogResponse>(`/stores/${selectedMembership.store.id}/catalog`),
        apiRequest<StoreDetails>(`/stores/${selectedMembership.store.id}`),
        selectedMembership.role !== "EMPLOYEE"
          ? apiRequest<StoreMember[]>(`/stores/${selectedMembership.store.id}/members`)
          : Promise.resolve(null),
      ]);
      let nextMembers: StoreMember[];
      if (selectedMembership.role !== "EMPLOYEE") {
        nextMembers = fetchedMembers!;
      } else {
        nextMembers = employeeBoardMembers(nextBoard);
      }
      if (generation !== storeLoadGeneration.current) {
        // A date change must not drop a pending catalog/membership refresh.
        fullRefreshPending.current = true;
        return;
      }
      viewDateRef.current = targetDate;
      setViewDate(targetDate);
      currentDayRef.current = day.businessDate;
      setCurrentDay(day); setBoard(deduplicateBoardRows(nextBoard)); setCatalog(nextCatalog); setStoreDetails({ ...nextStoreDetails, timezone: day.timezone }); setMembers(nextMembers);
    } catch (caught) {
      if (full && generation !== storeLoadGeneration.current) fullRefreshPending.current = true;
      if (generation === storeLoadGeneration.current) { lastReadError.current = caught; setError(errorMessage(caught)); }
    }
  }, [membership]);

  useEffect(() => {
    const queue = createRefreshQueue(readStore);
    refreshQueue.current = queue;
    return () => {
      queue.dispose();
      storeLoadGeneration.current += 1;
    };
  }, [readStore]);
  const loadStore = useCallback(() => {
    refreshCalendar();
    fullRefreshPending.current = true;
    // Invalidate an in-flight board response immediately.
    storeLoadGeneration.current += 1;
    return refreshQueue.current?.request() ?? Promise.resolve();
  }, [readStore, refreshCalendar]);
  const reloadSavedRecords = useCallback(async () => {
    await loadStore();
    if (lastReadError.current) throw lastReadError.current;
  }, [loadStore]);
  useEffect(() => {
    const task = saveState.tasks.find(task => task.id === saveState.recovery);
    if (!task || !me || saveState.restoreBlocked) return;
    if (membership?.store.id !== task.storeId) {
      const selected = me.memberships.find(item => item.store.id === task.storeId);
      if (!selected) return;
      saves.leaveView(); storeLoadGeneration.current += 1;
      viewDateRef.current = task.businessDate; setViewDate(""); setMembership(selected);
      setCurrentDay(null); setBoard(null); setStoreDetails(null);
      browserStorage.setItem("massage_note_store_id", selected.store.id);
    } else if (viewDateRef.current !== task.businessDate) {
      saves.leaveView(); viewDateRef.current = task.businessDate; storeLoadGeneration.current += 1;
      void refreshQueue.current?.request();
    }
  }, [saves, saveState.recovery, saveState.restoreBlocked, me, membership]);
  const selectDate = (date: string) => {
    if (date === viewDateRef.current && date === viewDate) return;
    saves.leaveView();
    viewDateRef.current = date;
    storeLoadGeneration.current += 1;
    void refreshQueue.current?.request();
  };

  useEffect(() => { void loadMe(); }, [loadMe]);
  useEffect(() => { if (membership) void loadStore(); }, [membership, loadStore]);
  useEffect(() => {
    if (!membership) return;
    let date = new Date().toDateString();
    const refreshDate = () => {
      const next = new Date().toDateString();
      if (next !== date) { date = next; void loadStore(); }
    };
    const timer = window.setInterval(refreshDate, 1000);
    window.addEventListener("focus", refreshDate);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refreshDate); };
  }, [membership, loadStore]);
  const realtimeState = useStoreRealtime(membership?.store.id, async change => {
    // Automatic synchronization refreshes board data while retaining the month calendar cache.
    const scope = boardRefreshScope(change, viewDateRef.current, board?.statistics.cashBalance?.resetDate);
    if (scope === "none") return;
    if (scope === "full") fullRefreshPending.current = true;
    storeLoadGeneration.current += 1;
    await refreshQueue.current?.request();
    if (lastReadError.current) throw lastReadError.current;
  });

  if (loading) return <LoadingPage />;
  if (!me) return <main className="center-page"><section className="error-card"><h1>暂时无法打开系统</h1><p>{error}</p><button className="primary-action" onClick={() => window.location.reload()} type="button">重新加载</button></section></main>;
  if (me.needsProfile) return <ProfileSetup onDone={loadMe} />;
  if (!membership) return <StoreSetup me={me} onDone={loadMe} />;
  const navigation = { active: "today" as const, storeId: membership.store.id, role: membership.role };
  const storeSwitcher = me.memberships.length > 1 ? (
    <select className="store-switcher" aria-label="切换店铺" value={membership.store.id} onChange={(event) => {
      const selected = me.memberships.find((item) => item.store.id === event.target.value);
      if (!selected || selected.store.id === membership.store.id) return;
      saves.leaveView();
      storeLoadGeneration.current += 1;
      viewDateRef.current = "";
      setViewDate("");
      setInitialRecordId("");
      setMembership(selected);
      setCurrentDay(null);
      setBoard(null);
      setStoreDetails(null);
      browserStorage.setItem("massage_note_store_id", selected.store.id);
      const url = new URL(window.location.href);
      url.searchParams.set("store", selected.store.id);
      url.searchParams.delete("date");
      url.searchParams.delete("record");
      window.history.replaceState(null, "", url);
    }}>
      {me.memberships.map(({ store }) => <option key={store.id} value={store.id} translate="no">{store.name}</option>)}
    </select>
  ) : null;
  if (!currentDay || !board || !catalog || !storeDetails) {
    return <Workspace className="app-shell" navigation={navigation}>
      {lastReadError.current
        ? <section className="error-card"><div className="today-heading"><h1>暂时无法读取店铺</h1>{storeSwitcher}</div>{error && <p role="alert">{error}</p>}<button className="primary-action" onClick={() => void loadStore()} type="button">重新加载</button></section>
        : <LoadingStatus message="正在读取店铺数据…" />}
    </Workspace>;
  }
  if (catalog.serviceItems.length === 0) return <CatalogSetup key={membership.store.id} membership={membership} onDone={loadStore} storeSwitcher={storeSwitcher} />;

  const dateCalendar = <BusinessDatePicker inline={wideLayout} storeId={membership.store.id} value={viewDate} max={membership.role === "EMPLOYEE" ? currentDay.businessDate : undefined} cache={calendarCache} refreshKey={String(calendarRevision)} ariaLabel="查看营业日" onChange={selectDate} />;
  const dateHint = viewDate === currentDay.businessDate ? "" : viewDate > currentDay.businessDate ? "未来营业日；可提前添加员工" : membership.role === "EMPLOYEE" ? "历史营业日；只显示你自己的记工" : "历史营业日；已日结时须先取消日结才能修改";
  const dateLabel = viewDate === currentDay.businessDate ? "当前营业日：" : membership.role === "EMPLOYEE" ? "查看自己的营业日" : "查看营业日";
  const returnToToday = viewDate !== currentDay.businessDate && <button className="secondary-action" type="button" onClick={() => selectDate(currentDay.businessDate)}>返回今天</button>;

  return (
    <Workspace className="app-shell" navigation={{ ...navigation, assistant: <FloatingAiAssistant key={`work-ai-${membership.store.id}`} storeId={membership.store.id} timezone={currentDay.timezone} type="work" onWorkChanged={loadStore} /> }}>
      <TodayBoard
        wideLayout={wideLayout}
        heading={<><p className="eyebrow">{membership.store.name} · 店铺代码 {membership.store.storeCode}</p><h1>{viewDate === currentDay.businessDate ? "今日记工" : viewDate > currentDay.businessDate ? "未来记工" : "历史记工"}</h1><p className="business-date">{chineseDate(viewDate)} <span className={`sync-status ${realtimeState === "网络已断开" ? "offline" : ""}`}>{realtimeState}</span></p></>}
        storeSwitcher={storeSwitcher}
        returnToToday={returnToToday}
        dateControls={<section className="history-toolbar" aria-label="切换营业日">
          <div className="history-date-form"><div className="business-date-field"><span>{dateLabel}</span>{dateCalendar}</div></div>
          {dateHint && <span>{dateHint}</span>}
        </section>}
        calendar={wideLayout ? dateCalendar : null}
        loadError={error}
        key={`today-${membership.store.id}-${viewDate}`} membership={membership} store={storeDetails} currentDay={{ ...currentDay, businessDate: viewDate }} isCurrentBusinessDay={viewDate === currentDay.businessDate} isFutureBusinessDay={viewDate > currentDay.businessDate} board={board} catalog={catalog} members={members} initialRecordId={initialRecordId || undefined} onInitialRecordOpened={() => { setInitialRecordId(""); const url = new URL(window.location.href); url.searchParams.delete("record"); window.history.replaceState(null, "", `${url.pathname}${url.search}`); }} onReload={loadStore} onSaveReload={reloadSavedRecords} />
    </Workspace>
  );
}
