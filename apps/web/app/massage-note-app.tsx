"use client";

import {
  newPriceOption,
  priceOptionsPayload,
  ServicePriceOptions,
} from "./manage/service-price-options";
import { NumericInput } from "./numeric-input";

import { cents as amount } from "../lib/money";
import { appHref } from "../lib/demo-mode";

import { useAutoDismissState } from "./use-auto-dismiss-state";

import {
  WorkRecordSaveProvider,
  useWorkRecordSaveManager,
  useWorkRecordSaveTasks,
} from "./work-record-save-provider";
import { createRefreshQueue, type RefreshOutcome } from "../lib/refresh-queue";
import { browserStorage } from "../lib/browser-storage";
import { createBusinessDateCalendarCache } from "../lib/business-date-calendar-cache";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { apiRequest, errorMessage, refreshReadTimeoutMs } from "../lib/api";
import { deduplicateMembershipRows } from "../lib/board";
import { businessDateFor } from "@massage-note/domain";
import type {
  BoardResponse,
  CatalogResponse,
  CurrentBusinessDay,
  MeResponse,
  MembershipSummary,
  StoreDetails,
  StoreMember,
  WorkRecord,
} from "../lib/types";
import { TodayBoard } from "./today-board";
import { useStoreRealtime, type RealtimeChange } from "../lib/realtime";
import {
  loadBoardFor,
  loadCurrentDayFor,
  loadDetailsFor,
  minRevision,
  type BoardRead,
  type Revisioned,
} from "../lib/store-reads";
import { boardRefreshScope } from "../lib/realtime-scope";
import {
  bootHintMatches,
  readStoreBootHint,
  saveStoreBootHint,
  type StoreBootHint,
} from "../lib/store-boot-hint";
import { Workspace } from "./app-nav";
import { FloatingAiAssistant } from "./floating-ai-assistant";
import { BusinessDatePicker } from "./business-date-picker";
import { useLanguage } from "./language-provider";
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
function serverWorkLayoutSnapshot() {
  return false;
}

function chineseDate(value: string): string {
  const [year, month, day] = value.split("-");
  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;
}

function employeeBoardMembers(board: BoardResponse): StoreMember[] {
  return board.rows.map((row) => ({
    ...row.membership,
    version: 1,
    defaultCommissionBps: null,
    closingDeliveryEnabled: false,
    closingDeliveryPhoneE164: null,
    closingImageLocale: null,
    deletedAt: null,
  }));
}

/**
 * The store revision the first applied full read of one store covers, for that store's first realtime connection
 * (`SubscribeOptions.baseline`). Settled once: with the read's revision, or undefined when it failed.
 */
function createOpeningBaseline() {
  let resolve!: (revision: number | undefined) => void;
  const promise = new Promise<number | undefined>((done) => {
    resolve = done;
  });
  let settled = false;
  return {
    promise,
    get settled() {
      return settled;
    },
    settle(revision: number | undefined) {
      if (!settled) {
        settled = true;
        resolve(revision);
      }
    },
  };
}
const deviceBusinessDate = () =>
  businessDateFor({
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    startAt: new Date(),
  });
const requestedDateParam = (params: URLSearchParams) => {
  const date = params.get("date");
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
};

/** The first full read of the store the previous page selected, started beside `/me`. */
interface BootReads {
  hint: StoreBootHint;
  date: string;
  board: Promise<BoardRead>;
  details: ReturnType<typeof loadDetailsFor>;
  day: Promise<Revisioned<CurrentBusinessDay>>;
}
function startBootReads(): BootReads | null {
  const params = new URL(window.location.href).searchParams;
  const requestedStore = params.get("store");
  const hint = readStoreBootHint(requestedStore);
  const remembered = browserStorage.getItem("massage_note_store_id");
  // The page selects the requested store, else the remembered one; a hint for another store would be wasted.
  if (!hint || (!requestedStore && remembered && remembered !== hint.storeId)) return null;
  // The same target the first read computes: the requested date, else the device's business date (an employee
  // cannot open a future date). The current day is not known yet, so that read applies the weekly dispatch.
  const today = deviceBusinessDate();
  const requested = requestedDateParam(params);
  const date = requested && !(hint.role === "EMPLOYEE" && requested > today) ? requested : today;
  const reads: BootReads = {
    hint,
    date,
    board: loadBoardFor(hint.storeId, date, true),
    details: loadDetailsFor(hint.storeId, hint.role),
    day: loadCurrentDayFor(hint.storeId),
  };
  // Results are used only after `/me` confirms the store and role; a failed guess is read again normally.
  for (const read of [reads.board, reads.details, reads.day]) read.catch(() => undefined);
  return reads;
}

// The board read orders records by start time, then id.
function byStartThenId(left: WorkRecord, right: WorkRecord): number {
  if (left.startAt !== right.startAt) return left.startAt < right.startAt ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function deduplicateBoardRows(board: BoardResponse): BoardResponse {
  return {
    ...board,
    rows: deduplicateMembershipRows(board.rows),
  };
}

function LoadingPage({ message = "正在加载记工表…" }: { message?: string }) {
  return (
    <main className="center-page">
      <LoadingStatus message={message} />
    </main>
  );
}

function LoadingStatus({ message }: { message: string }) {
  return (
    <div className="loading-card" role="status">
      <span className="spinner" aria-hidden="true" />
      <strong>{message}</strong>
    </div>
  );
}

function ProfileSetup({ onDone }: { onDone: () => Promise<void> }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");
  return (
    <main className="center-page">
      <form
        className="setup-card"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          apiRequest("/me/profile", { method: "PATCH", body: { firstName, lastName } })
            .then(onDone)
            .catch((caught) => setError(errorMessage(caught)))
            .finally(() => setBusy(false));
        }}
      >
        <p className="eyebrow">首次使用</p>
        <h1>先填写你的姓名</h1>
        <p className="field-help">
          姓名用于创建店铺、加入申请和审计记录。店内显示名之后可单独修改。
        </p>
        <div className="editor-grid">
          <label className="field-label">
            名
            <input
              autoComplete="given-name"
              required
              maxLength={50}
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
            />
          </label>
          <label className="field-label">
            姓
            <input
              autoComplete="family-name"
              required
              maxLength={50}
              value={lastName}
              onChange={(event) => setLastName(event.target.value)}
            />
          </label>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary-action" type="submit" disabled={busy}>
          {busy ? "正在保存…" : "保存并继续"}
        </button>
      </form>
    </main>
  );
}

function StoreSetup({
  me,
  onDone,
}: {
  me: MeResponse;
  onDone: (storeId?: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<StoreAccessMode | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <main className="center-page">
      <section className="setup-card">
        {submitted ? (
          <>
            <h1>加入申请已提交</h1>
            <p className="field-help">店主或经理批准后，可检查审批结果来更新店铺列表。</p>
            <button
              className="secondary-action"
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void onDone().finally(() => setBusy(false));
              }}
            >
              {busy ? "正在检查…" : "检查审批结果"}
            </button>
          </>
        ) : mode ? (
          <>
            <div className="modal-heading">
              <h1>{mode === "create" ? "创建新店" : "加入已有店铺"}</h1>
              <button
                className="close-button"
                type="button"
                disabled={busy}
                onClick={() => setMode(null)}
              >
                返回
              </button>
            </div>
            <StoreAccessForm
              key={mode}
              mode={mode}
              firstName={me.firstName?.trim() ?? ""}
              onBusyChange={setBusy}
              onGranted={(store) => onDone(store.id)}
              onPending={() => setSubmitted(true)}
            />
          </>
        ) : (
          <>
            <h1>创建或加入店铺</h1>
            <div className="choice-grid" data-motion-content>
              <button type="button" onClick={() => setMode("create")}>
                <strong>创建新店</strong>
                <span>设置项目、提成和营业日</span>
              </button>
              <button type="button" onClick={() => setMode("join")}>
                <strong>加入已有店铺</strong>
                <span>使用 6 位店铺代码</span>
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function CatalogSetup({
  membership,
  onDone,
  storeSwitcher,
}: {
  membership: MembershipSummary;
  onDone: () => Promise<void>;
  storeSwitcher: ReactNode;
}) {
  const [services, setServices] = useState([
    {
      key: crypto.randomUUID(),
      fullName: "",
      shortName: "",
      priceOptions: [newPriceOption()],
      commission: "",
    },
  ]);
  const [addons, setAddons] = useState<
    Array<{
      key: string;
      name: string;
      shortName: string;
      duration: string;
      amount: string;
      commission: string;
    }>
  >([]);
  const [discounts, setDiscounts] = useState<
    Array<{ key: string; name: string; shortName: string; amount: string; percentage: boolean }>
  >([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useAutoDismissState("");
  if (membership.role === "EMPLOYEE") {
    return (
      <section className="setup-card">
        <div className="today-heading">
          <h1>项目尚未设置</h1>
          {storeSwitcher}
        </div>
        <p className="field-help">请联系店长或经理完成主要项目设置后再开始记工。</p>
        <button className="secondary-action" onClick={() => onDone()} type="button">
          重新检查
        </button>
      </section>
    );
  }
  return (
    <form
      className="setup-card setup-card--wide"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
          const commission = (value: string, label: string) => {
            if (!/^\d+(?:\.\d{0,2})?$/.test(value.trim()) || Number(value) > 100)
              throw new Error(`${label}必须在 0% 到 100% 之间`);
            return Math.round(Number(value) * 100);
          };
          const serviceItems = services.map((item) => ({
            fullName: item.fullName.trim(),
            shortName: item.shortName.trim(),
            priceOptions: priceOptionsPayload(item.priceOptions),
            ...(item.commission.trim()
              ? {
                  defaultCommissionBps: commission(
                    item.commission,
                    `主要项目“${item.fullName}”提成`,
                  ),
                }
              : {}),
          }));
          const addonItems = addons.map((item) => ({
            name: item.name.trim(),
            shortName: item.shortName.trim(),
            amountCents: amount(item.amount, `额外项目“${item.name}”金额`),
            durationMinutes: item.duration.trim() ? Number(item.duration) : null,
            ...(item.commission.trim()
              ? { defaultCommissionBps: commission(item.commission, `额外项目“${item.name}”提成`) }
              : {}),
          }));
          const discountItems = discounts.map((item) => ({
            name: item.name.trim(),
            shortName: item.shortName.trim(),
            amountCents: item.percentage ? 0 : amount(item.amount, `折扣“${item.name}”金额`),
            ...(item.percentage
              ? { rateBps: commission(item.amount, `折扣“${item.name}”比例`) }
              : {}),
          }));
          apiRequest(`/stores/${membership.store.id}/catalog/setup`, {
            method: "POST",
            idempotent: true,
            body: { serviceItems, addonItems, discountItems },
          })
            .then(onDone)
            .catch((caught) => setError(errorMessage(caught)))
            .finally(() => setBusy(false));
        } catch (caught) {
          setError(errorMessage(caught));
          setBusy(false);
        }
      }}
    >
      <p className="eyebrow">首次设置</p>
      <div className="today-heading">
        <h1>设置店铺项目</h1>
        {storeSwitcher}
      </div>
      <h2 className="setup-section-title">主要项目</h2>
      <div className="setup-lines">
        {services.map((item, index) => (
          <div className="setup-line setup-line--service" key={item.key}>
            <label>
              项目全名
              <input
                required
                placeholder="例如：Body Massage"
                value={item.fullName}
                onChange={(event) =>
                  setServices((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, fullName: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              简称
              <input
                required
                placeholder="Body"
                maxLength={30}
                value={item.shortName}
                onChange={(event) =>
                  setServices((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, shortName: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              项目提成（%）
              <NumericInput
                inputMode="decimal"
                placeholder="可留空"
                value={item.commission}
                onChange={(event) =>
                  setServices((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, commission: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            {services.length > 1 && (
              <button
                className="danger-link"
                type="button"
                onClick={() =>
                  setServices((current) => current.filter((row) => row.key !== item.key))
                }
              >
                移除第 {index + 1} 项
              </button>
            )}
            <ServicePriceOptions
              options={item.priceOptions}
              itemName={item.shortName}
              setOptions={(update) => {
                setServices((current) =>
                  current.map((service) =>
                    service.key === item.key
                      ? {
                          ...service,
                          priceOptions:
                            typeof update === "function" ? update(service.priceOptions) : update,
                        }
                      : service,
                  ),
                );
              }}
            />
          </div>
        ))}
      </div>
      <button
        className="secondary-action"
        type="button"
        onClick={() =>
          setServices((current) => [
            ...current,
            {
              key: crypto.randomUUID(),
              fullName: "",
              shortName: "",
              priceOptions: [newPriceOption()],
              commission: "",
            },
          ])
        }
      >
        ＋ 再加一个项目
      </button>
      <h2 className="setup-section-title">额外项目（可选）</h2>
      <div className="setup-lines">
        {addons.map((item, index) => (
          <div className="setup-line setup-line--addon" key={item.key}>
            <label>
              名称
              <input
                required
                placeholder="例如：热石"
                value={item.name}
                onChange={(event) =>
                  setAddons((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, name: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              简称
              <input
                required
                maxLength={30}
                value={item.shortName}
                onChange={(event) =>
                  setAddons((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, shortName: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              分钟
              <NumericInput
                inputMode="numeric"
                min="0"
                max="720"
                placeholder="可留空"
                value={item.duration}
                onChange={(event) =>
                  setAddons((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, duration: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              金额（美元）
              <NumericInput
                required
                inputMode="decimal"
                value={item.amount}
                onChange={(event) =>
                  setAddons((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, amount: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              项目提成（%）
              <NumericInput
                inputMode="decimal"
                placeholder="可留空"
                value={item.commission}
                onChange={(event) =>
                  setAddons((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, commission: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <button
              className="danger-link"
              type="button"
              onClick={() => setAddons((current) => current.filter((row) => row.key !== item.key))}
            >
              移除第 {index + 1} 项
            </button>
          </div>
        ))}
      </div>
      <button
        className="secondary-action"
        type="button"
        onClick={() =>
          setAddons((current) => [
            ...current,
            {
              key: crypto.randomUUID(),
              name: "",
              shortName: "",
              duration: "",
              amount: "",
              commission: "",
            },
          ])
        }
      >
        ＋ 添加额外项目
      </button>
      <h2 className="setup-section-title">折扣项目（可选）</h2>
      <div className="setup-lines">
        {discounts.map((item, index) => (
          <div className="setup-line setup-line--discount" key={item.key}>
            <label>
              名称
              <input
                required
                placeholder="例如：会员优惠"
                value={item.name}
                onChange={(event) =>
                  setDiscounts((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, name: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              简称
              <input
                required
                maxLength={30}
                value={item.shortName}
                onChange={(event) =>
                  setDiscounts((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, shortName: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <label>
              类型
              <select
                value={item.percentage ? "percentage" : "fixed"}
                onChange={(event) =>
                  setDiscounts((current) =>
                    current.map((row) =>
                      row.key === item.key
                        ? { ...row, percentage: event.target.value === "percentage" }
                        : row,
                    ),
                  )
                }
              >
                <option value="fixed">固定金额</option>
                <option value="percentage">按百分比</option>
              </select>
            </label>
            <label>
              {item.percentage ? "比例（%）" : "金额（美元）"}
              <NumericInput
                required
                inputMode="decimal"
                value={item.amount}
                onChange={(event) =>
                  setDiscounts((current) =>
                    current.map((row) =>
                      row.key === item.key ? { ...row, amount: event.target.value } : row,
                    ),
                  )
                }
              />
            </label>
            <button
              className="danger-link"
              type="button"
              onClick={() =>
                setDiscounts((current) => current.filter((row) => row.key !== item.key))
              }
            >
              移除第 {index + 1} 项
            </button>
          </div>
        ))}
      </div>
      <button
        className="secondary-action"
        type="button"
        onClick={() =>
          setDiscounts((current) => [
            ...current,
            { key: crypto.randomUUID(), name: "", shortName: "", amount: "", percentage: false },
          ])
        }
      >
        ＋ 添加折扣项目
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button className="primary-action" type="submit" disabled={busy} data-motion-busy={busy}>
        {busy ? "正在保存…" : "确认设置并进入今日记工"}
      </button>
    </form>
  );
}

export function MassageNoteApp() {
  return (
    <WorkRecordSaveProvider>
      <MassageNotePage />
    </WorkRecordSaveProvider>
  );
}

function MassageNotePage() {
  const { t } = useLanguage();
  const saves = useWorkRecordSaveManager()!;
  const saveState = useWorkRecordSaveTasks(saves);
  const wideLayout = useSyncExternalStore(
    subscribeWideWorkLayout,
    wideWorkLayoutSnapshot,
    serverWorkLayoutSnapshot,
  );
  const [me, setMe] = useState<MeResponse | null>(null);
  const [membership, setMembership] = useState<MembershipSummary | null>(null);
  const currentDayRef = useRef("");
  const [currentDay, setCurrentDay] = useState<CurrentBusinessDay | null>(null);
  const viewDateRef = useRef("");
  const [initialRecordId, setInitialRecordId] = useState("");
  const [board, setBoard] = useState<BoardResponse | null>(null);
  // The header, calendar and date-scoped actions follow the board that has actually loaded.
  const viewDate = board?.businessDate ?? "";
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
    setCalendarRevision((current) => current + 1);
  }, [calendarCache]);

  const loadMe = useCallback(async (storeId?: string, keepBoardView = false) => {
    try {
      const profile = await apiRequest<MeResponse>("/me", { timeoutMs: refreshReadTimeoutMs });
      setMe(profile);
      if (profile.memberships.length > 0) {
        const params = new URL(window.location.href).searchParams;
        const requestedStore = storeId ?? params.get("store");
        const remembered = browserStorage.getItem("massage_note_store_id");
        const selected =
          profile.memberships.find((item) => item.store.id === requestedStore) ??
          profile.memberships.find((item) => item.store.id === remembered) ??
          profile.memberships[0]!;
        if (!keepBoardView) {
          const requestedDate = requestedDateParam(params);
          if (requestedDate) viewDateRef.current = requestedDate;
          setInitialRecordId(params.get("record") ?? "");
        }
        setMembership(selected);
        browserStorage.setItem("massage_note_store_id", selected.store.id);
        saveStoreBootHint(selected);
      } else {
        setMembership(null);
        saveStoreBootHint(null);
      }
    } catch (caught) {
      if ((caught as { status?: number }).status === 401) {
        window.location.replace(appHref("/login"));
        return;
      }
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  const bootReads = useRef<BootReads | null>(null);
  // The device date the server last contradicted. The server ignores a device clock that is too far off, so while
  // the device still shows that date its guess is wrong: reads use the last confirmed day and confirm it serially.
  const distrustedDeviceDate = useRef("");
  const fullRefreshPending = useRef(true);
  // A board-only refresh of a future date still re-runs the weekly dispatch apply, which re-ranks that board.
  const applyPending = useRef(false);
  const lastReadError = useRef<unknown>(null);
  const refreshQueue = useRef<ReturnType<typeof createRefreshQueue> | null>(null);
  // The board shown, for merging a committed record synchronously; every board update goes through showBoard.
  const boardRef = useRef<BoardResponse | null>(null);
  const showBoard = useCallback((next: BoardResponse | null) => {
    boardRef.current = next;
    setBoard(next);
  }, []);
  // Counts applied full reads, so lists that only full resyncs reach (the closing deliveries) re-read with them.
  const [fullReadRevision, setFullReadRevision] = useState(0);
  // A merged record is on the board but its statistics come with the next applied read.
  const [statisticsSyncing, setStatisticsSyncing] = useState(false);
  // The board read applied last, with the store revision its response carried (a lower bound of what it shows).
  const lastBoardRead = useRef<{
    storeId: string;
    date: string;
    revision: number | undefined;
  } | null>(null);
  // One per store selection: a new promise when the store changes, so a store opened again gets a fresh baseline.
  const selectedStoreId = membership?.store.id;
  const openingBaseline = useMemo(
    () => (selectedStoreId ? createOpeningBaseline() : null),
    [selectedStoreId],
  );
  const readStore = useCallback(async (): Promise<RefreshOutcome> => {
    if (!membership) return;
    const generation = ++storeLoadGeneration.current;
    // Only this store's first applied full read sets the baseline of its first realtime connection.
    const opening = openingBaseline && !openingBaseline.settled ? openingBaseline : null;
    const full = fullRefreshPending.current;
    const applyRequested = applyPending.current;
    fullRefreshPending.current = false;
    applyPending.current = false;
    lastReadError.current = null;
    // A read that applies nothing must not lose a pending catalog/membership refresh or a future-date apply.
    const rearm = () => {
      if (full) fullRefreshPending.current = true;
      if (applyRequested) applyPending.current = true;
    };
    const superseded = (): RefreshOutcome => {
      rearm();
      return "superseded";
    };
    const selectedMembership = membership;
    setError("");
    const storeId = selectedMembership.store.id;
    const loadBoard = (date: string, apply: boolean) => loadBoardFor(storeId, date, apply);
    // The server never changes a board before its current business day (and only once for that day), so a known past
    // date skips the apply. While the current day is unknown the apply is always sent.
    const appliesTo = (date: string, fullRead: boolean, today: string) =>
      today !== "" && date < today
        ? false
        : fullRead || (applyRequested && (today === "" || date > today));
    const loadDetails = () => loadDetailsFor(storeId, selectedMembership.role);
    const targetFor = (today: string) => {
      const requestedDate =
        !viewDateRef.current || viewDateRef.current === currentDayRef.current
          ? today
          : viewDateRef.current;
      return selectedMembership.role === "EMPLOYEE" && requestedDate > today
        ? today
        : requestedDate;
    };
    // The server derives the business day from this device's time zone and clock, so the device's own date is
    // almost always the answer. Reading with it while the server confirms keeps the board off a serial chain.
    // A device whose date the server contradicted guesses the last confirmed day instead, so a skewed clock never
    // reads, applies and discards another date's board and store details on every refresh.
    const deviceDate = deviceBusinessDate();
    const deviceTrusted = deviceDate !== distrustedDeviceDate.current;
    const guessedDate = targetFor(
      deviceTrusted || !currentDayRef.current ? deviceDate : currentDayRef.current,
    );
    const guessedFull = full || guessedDate !== viewDateRef.current;
    const guessedApply = appliesTo(guessedDate, guessedFull, currentDayRef.current);
    // The first read may take over the reads this page load started beside `/me`, once `/me` chose that store and role.
    const boot = bootReads.current;
    bootReads.current = null;
    const booted =
      boot &&
      bootHintMatches(boot.hint, selectedMembership) &&
      boot.date === guessedDate &&
      guessedFull &&
      guessedApply
        ? boot
        : null;
    const guessedBoard = booted
      ? booted.board.catch(() => loadBoard(guessedDate, guessedApply))
      : loadBoard(guessedDate, guessedApply);
    const guessedDetails = booted
      ? booted.details.catch(() => loadDetails())
      : guessedFull
        ? loadDetails()
        : null;
    guessedBoard.catch(() => undefined);
    guessedDetails?.catch(() => undefined);
    const noteBoardRead = (date: string, nextBoard: BoardRead) => {
      lastBoardRead.current = { storeId, date, revision: nextBoard.revision };
    };
    const applyBoard = (date: string, nextBoard: BoardRead) => {
      showBoard(deduplicateBoardRows(nextBoard.value));
      noteBoardRead(date, nextBoard);
      setStatisticsSyncing(false);
      if (selectedMembership.role === "EMPLOYEE") setMembers(employeeBoardMembers(nextBoard.value));
    };
    try {
      if (deviceTrusted && !guessedFull && !guessedApply && guessedDate === currentDayRef.current) {
        // Viewing today, and the device's business date still matches the server's last answer: re-asking the server
        // for it would only return the same date. A rollover changes the device date and takes the path below.
        const nextBoard = await guessedBoard;
        if (generation !== storeLoadGeneration.current) return superseded();
        applyBoard(guessedDate, nextBoard);
        return;
      }
      const dayRequest = () => loadCurrentDayFor(storeId);
      const dayRead = await (booted ? booted.day.catch(dayRequest) : dayRequest());
      const day = dayRead.value;
      // Trusted again once the device date changes (or the server agrees).
      distrustedDeviceDate.current = deviceDate !== day.businessDate ? deviceDate : "";
      const targetDate = targetFor(day.businessDate);
      const fullRead = full || targetDate !== viewDateRef.current;
      const apply = appliesTo(targetDate, fullRead, day.businessDate);
      // A guessed read that applied when the confirmed day says it need not (a past date read before the day was known)
      // is still this date's board: the server leaves a past board unchanged, and a board it did change is read again.
      const boardRequest =
        targetDate === guessedDate && (apply === guessedApply || guessedApply)
          ? guessedBoard
          : loadBoard(targetDate, apply);
      if (!fullRead) {
        // The full read of this date already applied the weekly dispatch; repeating it on every incremental refresh
        // ran a nine-query batch per open board for each save on any device.
        const nextBoard = await boardRequest;
        if (generation !== storeLoadGeneration.current) return superseded();
        viewDateRef.current = targetDate;
        currentDayRef.current = day.businessDate;
        setCurrentDay(day);
        applyBoard(targetDate, nextBoard);
        return;
      }
      const [nextBoard, [nextCatalog, nextStoreDetails, fetchedMembers]] = await Promise.all([
        boardRequest,
        guessedDetails ?? loadDetails(),
      ]);
      let nextMembers: StoreMember[];
      if (selectedMembership.role !== "EMPLOYEE") {
        nextMembers = fetchedMembers!.value;
      } else {
        nextMembers = employeeBoardMembers(nextBoard.value);
      }
      // A date change must not drop a pending catalog/membership refresh.
      if (generation !== storeLoadGeneration.current) return superseded();
      viewDateRef.current = targetDate;
      currentDayRef.current = day.businessDate;
      setCurrentDay(day);
      showBoard(deduplicateBoardRows(nextBoard.value));
      noteBoardRead(targetDate, nextBoard);
      setStatisticsSyncing(false);
      setCatalog(nextCatalog.value);
      setStoreDetails({ ...nextStoreDetails.value, timezone: day.timezone });
      setMembers(nextMembers);
      setFullReadRevision((current) => current + 1);
      // Every response this read applied; an employee's members come from the board.
      opening?.settle(
        minRevision([
          nextBoard.revision,
          nextCatalog.revision,
          nextStoreDetails.revision,
          dayRead.revision,
          ...(selectedMembership.role !== "EMPLOYEE" ? [fetchedMembers!.revision] : []),
        ]),
      );
    } catch (caught) {
      if (generation !== storeLoadGeneration.current) return superseded();
      // The first connection then opens without a revision, as before, and the server's resync reads again.
      opening?.settle(undefined);
      // A failed full read stays pending, so a later board-only refresh upgrades to the full read it still owes.
      rearm();
      lastReadError.current = caught;
      setError(errorMessage(caught));
      throw caught;
    }
  }, [membership, openingBaseline, showBoard]);

  useEffect(() => {
    const queue = createRefreshQueue(readStore);
    refreshQueue.current = queue;
    return () => {
      queue.dispose();
      storeLoadGeneration.current += 1;
    };
  }, [readStore]);
  // Reads are serialized and a request made during a read always gets a trailing read, so a read in flight for the same
  // store and date is never older than the data on screen: requests do not discard it. Each caller waits for the
  // first read that starts after its request and gets that read's own error.
  const requestRead = useCallback(
    () => refreshQueue.current?.requestOwn() ?? Promise.resolve(),
    [],
  );
  const fullReload = useCallback(
    (calendar: boolean) => {
      if (calendar) refreshCalendar();
      fullRefreshPending.current = true;
      // The error is shown by the page; callers of a full reload only wait for it.
      return requestRead().catch(() => undefined);
    },
    [refreshCalendar, requestRead],
  );
  const loadStore = useCallback(() => fullReload(true), [fullReload, readStore]);
  // Weekly dispatch changes the roster and ranking, not work records or closings, so the month calendar stays.
  const reloadAfterWeeklyDispatch = useCallback(() => fullReload(false), [fullReload]);
  const reloadAfterMemberChange = useCallback(async () => {
    fullRefreshPending.current = true;
    try {
      await requestRead();
    } catch (caught) {
      if ((caught as { status?: number }).status !== 403) throw caught;
      // A manager can change their own role or deactivate their own membership.
      showBoard(null);
      setStoreDetails(null);
      await loadMe(membership?.store.id, true);
    }
  }, [loadMe, membership?.store.id, requestRead, showBoard]);
  // Saves and board actions change only board data: catalog, store settings and members stay as they are.
  const reloadBoard = useCallback(async () => {
    if (viewDateRef.current && currentDayRef.current && viewDateRef.current > currentDayRef.current)
      applyPending.current = true;
    await requestRead();
  }, [requestRead]);
  // Board actions, placeholder deletes, gift card sales and undos already succeeded when they reload: a failed read is
  // shown by the page, and must not reach the action as if the action itself had failed. Only the save manager's
  // refresh (onSaveReload) and the realtime handler get the read's error.
  const reloadAfterBoardAction = useCallback(
    () => reloadBoard().catch(() => undefined),
    [reloadBoard],
  );
  // Deletes, restores and gift card sales can also change the month calendar's marks.
  const reloadBoardAndCalendar = useCallback(() => {
    refreshCalendar();
    return reloadBoard().catch(() => undefined);
  }, [refreshCalendar, reloadBoard]);
  /**
   * Show a committed record from its write response before the board read returns. Returns false when the board cannot
   * place it (no row for the employee yet: the server adds one), so the caller waits for the read instead.
   */
  const mergeSavedRecord = useCallback(
    (saved: WorkRecord) => {
      const selected = membership;
      const current = boardRef.current;
      if (!selected || !current || current.storeId !== selected.store.id) return false;
      if (
        typeof saved?.id !== "string" ||
        typeof saved.businessDate !== "string" ||
        typeof saved.employeeMembershipId !== "string" ||
        typeof saved.startAt !== "string" ||
        typeof saved.version !== "number" ||
        !Array.isArray(saved.addonSnapshots) ||
        !Array.isArray(saved.discountSnapshots)
      )
        return false;
      const date = saved.businessDate.slice(0, 10);
      const boardDate = current.businessDate.slice(0, 10);
      const previous = current.rows
        .flatMap((row) => row.workRecords)
        .find((record) => record.id === saved.id);
      // Calendar marks: open dates with a non-placeholder record the viewer can see (an employee sees only their own).
      if (
        date !== boardDate ||
        saved.deletedAt ||
        (previous &&
          (previous.employeeMembershipId !== saved.employeeMembershipId ||
            (previous.status !== "PLACEHOLDER" && saved.status === "PLACEHOLDER")))
      )
        refreshCalendar();
      else if (
        saved.status !== "PLACEHOLDER" &&
        (selected.role !== "EMPLOYEE" || saved.employeeMembershipId === selected.id)
      ) {
        if (calendarCache.markOpen(selected.store.id, date))
          setCalendarRevision((value) => value + 1);
        else refreshCalendar();
      }
      if (boardDate !== viewDateRef.current) return false;
      // A read that already shows a later version of this record is newer than the write response.
      if (previous && previous.version > saved.version) return true;
      const stays = date === boardDate && !saved.deletedAt;
      const target = stays
        ? current.rows.find((row) => row.membershipId === saved.employeeMembershipId)
        : undefined;
      if (stays && !target) return false;
      // Board records carry only the employee's role, like the board read.
      const record = target
        ? ({ ...saved, employee: { role: target.membership.role } } as WorkRecord)
        : null;
      const rows = current.rows.map((row) => {
        const kept = row.workRecords.filter((item) => item.id !== saved.id);
        if (row === target) return { ...row, workRecords: [...kept, record!].sort(byStartThenId) };
        return kept.length === row.workRecords.length ? row : { ...row, workRecords: kept };
      });
      // Any read in flight may have started before the commit: it must not replace the merged record. Its callers move
      // to the board read the save requests next.
      storeLoadGeneration.current += 1;
      showBoard({ ...current, rows });
      setStatisticsSyncing(true);
      return true;
    },
    [membership, calendarCache, refreshCalendar, showBoard],
  );
  useEffect(() => {
    const task = saveState.tasks.find((task) => task.id === saveState.recovery);
    if (!task || !me || saveState.restoreBlocked) return;
    if (membership?.store.id !== task.storeId) {
      const selected = me.memberships.find((item) => item.store.id === task.storeId);
      if (!selected) return;
      saves.leaveView();
      storeLoadGeneration.current += 1;
      viewDateRef.current = task.businessDate;
      setMembership(selected);
      setCurrentDay(null);
      showBoard(null);
      setStoreDetails(null);
      browserStorage.setItem("massage_note_store_id", selected.store.id);
      saveStoreBootHint(selected);
    } else if (viewDateRef.current !== task.businessDate) {
      saves.leaveView();
      viewDateRef.current = task.businessDate;
      storeLoadGeneration.current += 1;
      void requestRead().catch(() => undefined);
    }
  }, [saves, saveState.recovery, saveState.restoreBlocked, me, membership, requestRead, showBoard]);
  const selectDate = (date: string) => {
    if (date === viewDateRef.current && date === viewDate) return;
    saves.leaveView();
    viewDateRef.current = date;
    storeLoadGeneration.current += 1;
    void requestRead().catch(() => undefined);
  };

  const bootStarted = useRef(false);
  useEffect(() => {
    // Once per page: Strict Mode replays this effect with the same refs.
    if (!bootStarted.current) {
      bootStarted.current = true;
      bootReads.current = startBootReads();
    }
    void loadMe();
  }, [loadMe]);
  useEffect(() => {
    if (membership) void loadStore();
  }, [membership, loadStore]);
  useEffect(() => {
    if (!membership) return;
    let date = new Date().toDateString();
    const refreshDate = () => {
      const next = new Date().toDateString();
      if (next !== date) {
        date = next;
        void loadStore();
      }
    };
    const timer = window.setInterval(refreshDate, 1000);
    window.addEventListener("focus", refreshDate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshDate);
    };
  }, [membership, loadStore]);
  /**
   * Whether the board on screen already includes a board-only change: true only when every change carries the
   * revision it was committed at, nothing else is owed, and the board read applied last (after the reads in flight
   * finish) is of this store and date and covers each of them. The board read's revision is read with its data, so
   * any commit at or below it is in that board, whoever wrote it. That is the usual echo of this page's own save,
   * whose board read already ran. Servers without revisions (the NAS) never match.
   */
  const boardReadCovers = useCallback(async (change: RealtimeChange) => {
    const revisions = change.changes.map((item) => item.revision);
    if (change.full || !revisions.length || revisions.some((revision) => revision === undefined))
      return false;
    await refreshQueue.current?.settled();
    const last = lastBoardRead.current;
    const shown = boardRef.current;
    return (
      !!last &&
      last.revision !== undefined &&
      !fullRefreshPending.current &&
      !applyPending.current &&
      shown?.storeId === last.storeId &&
      last.date === viewDateRef.current &&
      last.revision >= Math.max(...(revisions as number[]))
    );
  }, []);
  // The page starts its own first read (loadStore once the membership is set), so subscribing queues none, and the
  // first connection carries the revision that read covers, so the server confirms it instead of resyncing.
  const realtimeState = useStoreRealtime(
    membership?.store.id,
    async (change) => {
      // Automatic synchronization refreshes board data while retaining the month calendar cache.
      const scope = boardRefreshScope(
        change,
        viewDateRef.current,
        board?.statistics.cashBalance?.resetDate,
      );
      if (scope === "none") return;
      if (scope === "full") fullRefreshPending.current = true;
      else if (await boardReadCovers(change)) return;
      // The read in flight is kept: the queue reads again after it, so this change still lands.
      await requestRead();
    },
    { initialRead: false, baseline: openingBaseline?.promise },
  );

  if (loading) return <LoadingPage />;
  if (!me)
    return (
      <main className="center-page">
        <section className="error-card">
          <h1>暂时无法打开系统</h1>
          <p>{error}</p>
          <button className="primary-action" onClick={() => window.location.reload()} type="button">
            重新加载
          </button>
        </section>
      </main>
    );
  if (me.needsProfile) return <ProfileSetup onDone={loadMe} />;
  if (!membership) return <StoreSetup me={me} onDone={loadMe} />;
  const navigation = {
    active: "today" as const,
    storeId: membership.store.id,
    role: membership.role,
  };
  const storeSwitcher =
    me.memberships.length > 1 ? (
      <select
        className="store-switcher"
        aria-label="切换店铺"
        value={membership.store.id}
        onChange={(event) => {
          const selected = me.memberships.find((item) => item.store.id === event.target.value);
          if (!selected || selected.store.id === membership.store.id) return;
          saves.leaveView();
          storeLoadGeneration.current += 1;
          viewDateRef.current = "";
          setInitialRecordId("");
          setMembership(selected);
          setCurrentDay(null);
          showBoard(null);
          setStoreDetails(null);
          browserStorage.setItem("massage_note_store_id", selected.store.id);
          saveStoreBootHint(selected);
          const url = new URL(window.location.href);
          url.searchParams.set("store", selected.store.id);
          url.searchParams.delete("date");
          url.searchParams.delete("record");
          window.history.replaceState(null, "", url);
        }}
      >
        {me.memberships.map(({ store }) => (
          <option key={store.id} value={store.id} translate="no">
            {store.name}
          </option>
        ))}
      </select>
    ) : null;
  const mobileStoreSwitcher = wideLayout ? null : storeSwitcher;
  const headingStoreSwitcher = wideLayout ? storeSwitcher : null;
  if (!currentDay || !board || !catalog || !storeDetails) {
    return (
      <Workspace
        className="app-shell"
        navigation={navigation}
        mobileStoreSwitcher={mobileStoreSwitcher}
      >
        {lastReadError.current ? (
          <section className="error-card">
            <div className="today-heading">
              <h1>暂时无法读取店铺</h1>
              {headingStoreSwitcher}
            </div>
            {error && <p role="alert">{error}</p>}
            <button className="primary-action" onClick={() => void loadStore()} type="button">
              重新加载
            </button>
          </section>
        ) : (
          <LoadingStatus message="正在读取店铺数据…" />
        )}
      </Workspace>
    );
  }
  if (catalog.serviceItems.length === 0) {
    return (
      <Workspace
        className="center-page center-page--with-nav"
        navigation={navigation}
        mobileStoreSwitcher={mobileStoreSwitcher}
      >
        <CatalogSetup
          key={membership.store.id}
          membership={membership}
          onDone={loadStore}
          storeSwitcher={headingStoreSwitcher}
        />
      </Workspace>
    );
  }

  const dateCalendar = (
    <BusinessDatePicker
      inline={wideLayout}
      storeId={membership.store.id}
      value={viewDate}
      max={membership.role === "EMPLOYEE" ? currentDay.businessDate : undefined}
      cache={calendarCache}
      refreshKey={String(calendarRevision)}
      ariaLabel="查看营业日"
      ownerIncomeLabel={t("店长个人总收入")}
      onChange={selectDate}
    />
  );
  const dateHint =
    viewDate === currentDay.businessDate
      ? ""
      : viewDate > currentDay.businessDate
        ? "未来营业日；可提前添加员工"
        : membership.role === "EMPLOYEE"
          ? "历史营业日；只显示你自己的记工"
          : "历史营业日；已日结时须先取消日结才能修改";
  const dateLabel =
    viewDate === currentDay.businessDate
      ? "当前营业日："
      : membership.role === "EMPLOYEE"
        ? "查看自己的营业日"
        : "查看营业日";
  const returnToToday = viewDate !== currentDay.businessDate && (
    <button
      className="secondary-action"
      type="button"
      onClick={() => selectDate(currentDay.businessDate)}
    >
      返回今天
    </button>
  );

  return (
    <Workspace
      className="app-shell"
      mobileStoreSwitcher={mobileStoreSwitcher}
      navigation={{
        ...navigation,
        assistant: (
          <FloatingAiAssistant
            key={`work-ai-${membership.store.id}`}
            storeId={membership.store.id}
            timezone={currentDay.timezone}
            type="work"
            onWorkChanged={loadStore}
          />
        ),
      }}
    >
      <TodayBoard
        wideLayout={wideLayout}
        heading={
          <>
            <p className="eyebrow">
              {membership.store.name} · 店铺代码 {membership.store.storeCode}
            </p>
            <h1>
              {viewDate === currentDay.businessDate
                ? "今日记工"
                : viewDate > currentDay.businessDate
                  ? "未来记工"
                  : "历史记工"}
            </h1>
            <p className="business-date">
              {chineseDate(viewDate)}{" "}
              <span className={`sync-status ${realtimeState === "网络已断开" ? "offline" : ""}`}>
                {realtimeState}
              </span>
            </p>
          </>
        }
        storeSwitcher={headingStoreSwitcher}
        returnToToday={returnToToday}
        dateControls={
          <section className="history-toolbar" aria-label="切换营业日">
            <div className="history-date-form">
              <div className="business-date-field">
                <span>{dateLabel}</span>
                {dateCalendar}
              </div>
            </div>
            {dateHint && <span>{dateHint}</span>}
          </section>
        }
        calendar={wideLayout ? dateCalendar : null}
        loadError={error}
        key={`today-${membership.store.id}-${viewDate}`}
        membership={membership}
        store={storeDetails}
        currentDay={{ ...currentDay, businessDate: viewDate }}
        isCurrentBusinessDay={viewDate === currentDay.businessDate}
        isFutureBusinessDay={viewDate > currentDay.businessDate}
        board={board}
        catalog={catalog}
        members={members}
        initialRecordId={initialRecordId || undefined}
        onInitialRecordOpened={() => {
          setInitialRecordId("");
          const url = new URL(window.location.href);
          url.searchParams.delete("record");
          window.history.replaceState(null, "", `${url.pathname}${url.search}`);
        }}
        onReload={loadStore}
        onSaveReload={reloadBoard}
        onBoardChanged={reloadAfterBoardAction}
        onRecordsChanged={reloadBoardAndCalendar}
        onWeeklyDispatchSaved={reloadAfterWeeklyDispatch}
        onMembersChanged={reloadAfterMemberChange}
        onRecordSaved={mergeSavedRecord}
        fullReadRevision={fullReadRevision}
        statisticsSyncing={statisticsSyncing}
      />
    </Workspace>
  );
}
