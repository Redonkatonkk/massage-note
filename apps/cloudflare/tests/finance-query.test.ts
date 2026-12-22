import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import {
  compactFinanceGiftCardSaleFields,
  compactFinanceRecordFields,
} from "../../../packages/contracts/src/finance.ts";
import {
  calculateFinanceAnalytics,
  calculateWeekdayRevenueComparison,
  shiftAnalyticsDate,
} from "../../../packages/domain/src/finance-analytics.ts";
import { calculateFinanceTrends } from "../../../packages/domain/src/finance-trends.ts";
import {
  aggregatedFinanceAnalytics,
  aggregatedFinanceTrends,
  aggregatedWeekdayRevenueComparison,
  analyticsDates,
  timezoneSegments,
  type TrendGroup,
} from "../src/finance-query-analytics-values.mts";
import type { FinanceContext } from "../src/finance-query-context.mts";
import {
  csvCell,
  financeCsvStatements,
  financeDetailsStatements,
  giftCardSaleColumns,
  snapshotTables,
  workRecordColumns,
} from "../src/finance-query-details.mts";
import { financeSummaryStatements } from "../src/finance-query-summary.mts";
import worker from "../src/worker.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

type Env = Parameters<typeof worker.fetch>[1];
type Row = Record<string, unknown>;

/** Deterministic pseudo-random numbers so a failure can be reproduced. */
function random(seed: number) {
  let state = seed >>> 0;
  return (limit: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state % limit;
  };
}

const zones = [
  "America/New_York",
  "Asia/Kolkata",
  "Australia/Lord_Howe",
  "America/St_Johns",
  "Pacific/Chatham",
  "Europe/London",
  "UTC",
  // Morocco suspends daylight saving time for Ramadan, the shortest-lived offsets in current tz data.
  "Africa/Casablanca",
  "America/Santiago",
];

function localHour(timezone: string, instant: Date) {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(instant),
  );
}

function hourFromSegments(segments: ReturnType<typeof timezoneSegments>, startAt: string) {
  const segment = segments.find((entry) => startAt >= entry.from && startAt < entry.to)!;
  const minutes =
    Number(startAt.slice(11, 13)) * 60 + Number(startAt.slice(14, 16)) + segment.offset;
  return Math.floor((((minutes % 1440) + 1440) % 1440) / 60);
}

describe("finance analytics aggregation", () => {
  it("lists calendar dates exactly like repeated shiftAnalyticsDate across month ends and leap years", () => {
    const expected: string[] = [];
    for (let date = "1999-12-01"; date <= "2101-03-05"; date = shiftAnalyticsDate(date, 1))
      expected.push(date);
    expect(analyticsDates("1999-12-01", "2101-03-05")).toEqual(expected);
    expect(analyticsDates("2026-12-16", "2026-12-15")).toEqual([]);
    expect(analyticsDates("2028-02-29", "2028-02-29")).toEqual(["2028-02-29"]);
  });

  it("finds every offset change while sampling weekly", () => {
    // Daily sampling as the reference; weekly sampling must report the same changes from 2001 onwards.
    const start = Date.parse("2001-01-02T00:00:00.000Z"),
      end = Date.parse("2035-12-30T00:00:00.000Z");
    for (const zone of [
      "America/Sao_Paulo",
      "Africa/Casablanca",
      "Asia/Gaza",
      "Pacific/Apia",
      "Africa/Cairo",
      "America/Havana",
      "Asia/Tehran",
    ]) {
      const formatter = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
      const segments = timezoneSegments(
        zone,
        new Date(start).toISOString(),
        new Date(end).toISOString(),
      );
      for (let time = start; time < end; time += 86_400_000) {
        const instant = new Date(time).toISOString();
        const segment = segments.find((entry) => instant >= entry.from && instant < entry.to)!;
        const [hour, minute] = formatter.format(time).split(":").map(Number) as [number, number];
        expect(
          (((hour * 60 + minute - segment.offset) % 1440) + 1440) % 1440,
          `${zone} ${instant}`,
        ).toBe(0);
      }
    }
  });

  it("resolves local hours exactly like Intl across daylight saving changes and fractional offsets", () => {
    const next = random(7);
    const first = Date.parse("2024-01-03T00:00:00.000Z"),
      span = 3 * 365 * 86_400_000;
    for (const zone of zones) {
      const instants = Array.from({ length: 2000 }, () =>
        new Date(first + next(span / 60_000) * 60_000 + next(60_000)).toISOString(),
      ).sort();
      const segments = timezoneSegments(zone, instants[0]!, instants.at(-1)!);
      for (const instant of instants)
        expect(hourFromSegments(segments, instant), `${zone} ${instant}`).toBe(
          localHour(zone, new Date(instant)),
        );
      // Instants a minute either side of each change.
      for (const segment of segments.slice(1)) {
        const change = Date.parse(segment.from);
        for (const time of [change - 60_000, change, change + 59_999]) {
          const instant = new Date(time).toISOString();
          expect(hourFromSegments(segments, instant), `${zone} ${instant}`).toBe(
            localHour(zone, new Date(time)),
          );
        }
      }
    }
  });

  it("matches calculateFinanceAnalytics and calculateFinanceTrends on random record sets", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed);
      const dateTo = shiftAnalyticsDate("2026-11-20", next(60));
      const dateFrom = shiftAnalyticsDate(dateTo, -next(seed % 5 === 0 ? 400 : 70));
      const dates = analyticsDates(shiftAnalyticsDate(dateFrom, -40), dateTo);
      const pick = <T>(values: readonly T[]) => values[next(values.length)]!;
      const roles = ["OWNER", "MANAGER", "EMPLOYEE"];
      const records = Array.from({ length: next(600) }, () => {
        const businessDate = pick(dates);
        const timezone = next(5) ? "America/New_York" : pick(zones);
        const discounted = BigInt(next(20_000)),
          giftService = BigInt(next(4) ? 0 : next(25_000));
        return {
          businessDate,
          timezone,
          startAt: new Date(
            Date.parse(`${businessDate}T00:00:00Z`) + next(36 * 60) * 60_000 + next(60_000),
          ),
          isHighlighted: next(4) === 0,
          role: pick(roles),
          discountedFeePerformanceCents: discounted,
          giftCardServiceCents: next(3) ? giftService : null,
          totalLargeFeeWageCents: BigInt(next(9000)),
          cardServiceCents: next(3) ? BigInt(next(2) * next(9000)) : null,
          cashTipCents: next(2) ? BigInt(next(700)) : null,
          cardTipCents: next(2) ? BigInt(next(2) * next(500)) : null,
          giftCardTipCents: next(2) ? BigInt(next(300)) : null,
        };
      });
      const sales = Array.from({ length: next(30) }, () => {
        const cash = BigInt(next(2) * next(15_000)),
          card = BigInt(next(15_000) + 1);
        return {
          businessDate: pick(dates),
          cashCents: cash,
          cardCents: card,
          amountCents: cash + card,
        };
      });
      const closedDates = [
        ...new Set(Array.from({ length: next(dates.length) }, () => pick(dates))),
      ].sort();
      const lostCustomers = Array.from({ length: next(12) }, () => ({
        businessDate: pick(dates),
        customerCount: next(4) + 1,
      }));
      for (const highlightFilter of ["ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"] as const) {
        const selected = records.filter((record) =>
          highlightFilter === "ONLY_HIGHLIGHTED"
            ? record.isHighlighted
            : highlightFilter === "EXCLUDE_HIGHLIGHTED"
              ? !record.isHighlighted
              : true,
        );
        const salesUsed = highlightFilter === "ONLY_HIGHLIGHTED" ? [] : sales;
        const revenueOf = (record: (typeof records)[number]) =>
          record.discountedFeePerformanceCents - (record.giftCardServiceCents ?? 0n);
        const expected = calculateFinanceAnalytics({
          dateFrom,
          dateTo,
          closedDates,
          lostCustomers,
          records: selected.map((record) => ({ ...record, revenueCents: revenueOf(record) })),
          sales: salesUsed.map((sale) => ({
            businessDate: sale.businessDate,
            revenueCents: sale.amountCents,
          })),
        });
        const revenue = new Map<string, bigint>();
        for (const record of selected)
          revenue.set(
            record.businessDate,
            (revenue.get(record.businessDate) ?? 0n) + revenueOf(record),
          );
        for (const sale of salesUsed)
          revenue.set(sale.businessDate, (revenue.get(sale.businessDate) ?? 0n) + sale.amountCents);
        const buckets = new Map<string, { businessDate: string; hour: number; count: number }>();
        for (const record of selected) {
          if (record.businessDate < dateFrom || record.businessDate > dateTo) continue;
          const hour = localHour(record.timezone, record.startAt),
            key = `${record.businessDate} ${hour}`;
          const bucket = buckets.get(key) ?? { businessDate: record.businessDate, hour, count: 0 };
          bucket.count++;
          buckets.set(key, bucket);
        }
        const lost = new Map<string, number>();
        for (const row of lostCustomers)
          lost.set(row.businessDate, (lost.get(row.businessDate) ?? 0) + row.customerCount);
        const inRange = (date: string) => date >= dateFrom && date <= dateTo;
        const hasData =
          selected.some((record) => inRange(record.businessDate)) ||
          salesUsed.some((sale) => inRange(sale.businessDate)) ||
          lostCustomers.some((row) => inRange(row.businessDate)) ||
          closedDates.some(inRange);
        const encoded = new Map<string, string>();
        for (const bucket of buckets.values()) {
          encoded.set(
            bucket.businessDate,
            [encoded.get(bucket.businessDate), `${bucket.hour}:${bucket.count}`]
              .filter(Boolean)
              .join(","),
          );
        }
        expect(
          aggregatedFinanceAnalytics({
            dateFrom,
            dateTo,
            revenue,
            hours: encoded,
            lostCustomers: lost,
            closedDates,
            hasData,
          }),
          `seed ${seed} ${highlightFilter}`,
        ).toEqual(expected);
        if (highlightFilter === "ALL") {
          const records = selected.map((record) => ({
            ...record,
            revenueCents: revenueOf(record),
          }));
          const saleRevenue = sales.map((sale) => ({
            businessDate: sale.businessDate,
            revenueCents: sale.amountCents,
          }));
          const highlighted = new Map<string, bigint>(),
            nonHighlighted = new Map<string, bigint>();
          for (const record of records) {
            const target = record.isHighlighted ? highlighted : nonHighlighted;
            target.set(
              record.businessDate,
              (target.get(record.businessDate) ?? 0n) + record.revenueCents,
            );
          }
          for (const sale of saleRevenue)
            nonHighlighted.set(
              sale.businessDate,
              (nonHighlighted.get(sale.businessDate) ?? 0n) + sale.revenueCents,
            );
          const comparisonHasData =
            records.some((record) => inRange(record.businessDate)) ||
            sales.some((sale) => inRange(sale.businessDate)) ||
            closedDates.some(inRange);
          expect(
            aggregatedWeekdayRevenueComparison({
              dateFrom,
              dateTo,
              highlighted,
              nonHighlighted,
              closedDates,
              hasData: comparisonHasData,
            }),
            `seed ${seed} weekdays`,
          ).toEqual(
            calculateWeekdayRevenueComparison({
              dateFrom,
              dateTo,
              records,
              sales: saleRevenue,
              closedDates,
            }),
          );
        }

        const trendExpected = calculateFinanceTrends({
          dateTo,
          closedDates,
          highlightFilter,
          records: selected,
          sales: salesUsed,
        });
        const groups = new Map<string, TrendGroup>();
        for (const record of selected) {
          const key = `${record.businessDate} ${record.role} ${record.isHighlighted}`;
          const group = groups.get(key) ?? {
            businessDate: record.businessDate,
            role: record.role,
            isHighlighted: record.isHighlighted,
            count: 0,
            discountedFeePerformanceCents: 0n,
            totalLargeFeeWageCents: 0n,
            giftCardServiceCents: 0n,
            cashTipCents: 0n,
            cardTipCents: 0n,
            giftCardTipCents: 0n,
            cardAmountCents: 0n,
            cardPaymentCount: 0,
          };
          const cardAmount = (record.cardServiceCents ?? 0n) + (record.cardTipCents ?? 0n);
          group.count++;
          group.discountedFeePerformanceCents += record.discountedFeePerformanceCents;
          group.totalLargeFeeWageCents += record.totalLargeFeeWageCents;
          group.giftCardServiceCents += record.giftCardServiceCents ?? 0n;
          group.cashTipCents += record.cashTipCents ?? 0n;
          group.cardTipCents += record.cardTipCents ?? 0n;
          group.giftCardTipCents += record.giftCardTipCents ?? 0n;
          group.cardAmountCents += cardAmount;
          group.cardPaymentCount += cardAmount === 0n ? 0 : 1;
          groups.set(key, group);
        }
        expect(
          aggregatedFinanceTrends({
            dateTo,
            closedDates,
            groups: [...groups.values()],
            sales: salesUsed,
          }),
          `seed ${seed} ${highlightFilter} trends`,
        ).toEqual(trendExpected);
      }
    }
  });
});

describe("finance query SQL size", () => {
  it("keeps every statement within the D1 statement size and parameter limits", () => {
    const sql: string[] = [];
    const statement = { bind: () => statement };
    const database = {
      prepare: (text: string) => {
        sql.push(text);
        return statement;
      },
    } as unknown as D1Database;
    for (const paymentMethod of ["ALL", "CASH", "NON_CASH"] as const)
      for (const amountType of ["ALL", "SERVICE", "TIP"] as const) {
        for (const highlightFilter of ["ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"] as const)
          for (const members of [null, [randomUUID()]]) {
            const finance = {
              scope: { storeId: randomUUID(), id: randomUUID(), role: "OWNER" },
              dateFrom: "2026-01-01",
              dateTo: "2026-01-31",
              members,
              includeStoreLevelGiftCardSales: members === null,
              query: { membershipIds: members ?? [], paymentMethod, amountType, highlightFilter },
            } as unknown as FinanceContext;
            financeSummaryStatements(database, finance, new Date().toISOString());
            financeDetailsStatements(database, finance);
            financeDetailsStatements(database, finance, "compact");
            financeCsvStatements(database, finance);
          }
      }
    for (const text of sql) {
      expect(new TextEncoder().encode(text).length).toBeLessThan(100_000);
      const numbered = Math.max(
        0,
        ...Array.from(text.matchAll(/\?(\d+)/g), (match) => Number(match[1])),
      );
      const anonymous = (text.match(/\?(?!\d)/g) ?? []).length;
      // Statements use either numbered or anonymous parameters, and membership lists travel as one JSON parameter.
      expect(numbered === 0 || anonymous === 0).toBe(true);
      expect(Math.max(numbered, anonymous)).toBeLessThanOrEqual(10);
    }
  });
});

describe("finance query routes on D1", () => {
  let db: Env["DB"];
  let dispose: () => Promise<void>;
  const origin = "https://finance-query.test";
  const store = randomUUID(),
    otherStore = randomUUID(),
    largeStore = randomUUID();
  const owner = randomUUID(),
    staff = randomUUID(),
    stranger = randomUUID();
  const ownerMember = randomUUID(),
    staffMember = randomUUID(),
    strangerMember = randomUUID(),
    largeOwner = randomUUID();
  const recordId = randomUUID(),
    pendingId = randomUUID();
  const now = "2026-12-16T18:00:00.000Z";
  const day = "2026-12-14";
  let queries = 0;
  // Rows D1 returned in batches: the Worker deserializes every row, so long histories must stay compact.
  let rows = 0;
  // Wall time spent waiting for D1, including the local proxy's serialization; the rest approximates Worker CPU.
  let waited = 0;
  const timed = async <T>(work: Promise<T>) => {
    const start = performance.now();
    try {
      return await work;
    } finally {
      waited += performance.now() - start;
    }
  };

  function counted(database: Env["DB"]): Env["DB"] {
    return new Proxy(database, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key === "batch")
          return async (statements: unknown[]) => {
            queries++;
            const results = await timed(target.batch(statements as never));
            rows += results.reduce((sum, result) => sum + result.results.length, 0);
            return results;
          };
        if (key !== "prepare") return typeof value === "function" ? value.bind(target) : value;
        return (sql: string) => {
          const statement = target.prepare(sql);
          const wrap = (bound: typeof statement): typeof statement =>
            new Proxy(bound, {
              get(inner, name) {
                const method = Reflect.get(inner, name);
                if (name === "bind") return (...values: unknown[]) => wrap(inner.bind(...values));
                if (["first", "all", "run", "raw"].includes(String(name))) {
                  return (...args: unknown[]) => {
                    queries++;
                    return timed(
                      (method as (...input: unknown[]) => Promise<unknown>).apply(inner, args),
                    );
                  };
                }
                return typeof method === "function" ? method.bind(inner) : method;
              },
            });
          return wrap(statement);
        };
      },
    });
  }

  function request(
    path: string,
    uid: string | null = "owner",
    headers: Record<string, string> = {},
    storeId = store,
  ) {
    const env = {
      DB: counted(db),
      WEB_ORIGIN: origin,
      RATE_LIMIT: { getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }) },
      AUTH_PROCESSOR: { getByName: () => ({ fetch: async () => Response.json({ uid }) }) },
    } as unknown as Env;
    return worker.fetch(
      new Request(`${origin}/api/v1/stores/${storeId}/finance/${path}`, {
        headers: { ...(uid && { Cookie: "massage_note_session=finance-query" }), ...headers },
      }),
      env,
    );
  }

  beforeAll(async () => {
    const proxy = await getPlatformProxy<Pick<Env, "DB">>({
      configPath: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
      persist: false,
      envFiles: [],
      remoteBindings: false,
    });
    db = proxy.env.DB;
    dispose = proxy.dispose;
    await applyD1Migrations(db);
    const storeRow =
      db.prepare(`INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
      VALUES (?, ?, ?, 'America/New_York', '04:00', 6000, 'ACTIVE', ?)`);
    const user = db.prepare(
      "INSERT INTO users (id, firebase_uid, phone_e164, updated_at) VALUES (?, ?, ?, ?)",
    );
    const member =
      db.prepare(`INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const record =
      db.prepare(`INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
      start_at, status, main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents, total_large_fee_wage_cents,
      cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents, card_tip_cents, gift_card_tip_cents, total_tip_cents,
      actual_service_collected_cents, customer_total_paid_cents, employee_total_income_cents, cash_allocated_service_wage_cents,
      cash_acquired_service_wage_cents, cash_wage_shortfall_cents, note, is_highlighted, created_by, updated_by, updated_at)
      VALUES (?, ?, ?, ?, 'America/New_York', '04:00', ?, 'CONFIRMED', 10000, 10000, 10000, 6000, 6000, 4000, 6000, 0, 500, 0, 0, 500,
        10000, 10500, 6500, 2400, 2400, 0, ?, ?, ?, ?, ?)`);
    await db.batch([
      storeRow.bind(store, "381001", "Finance fixture", now),
      storeRow.bind(otherStore, "381002", "Other fixture", now),
      storeRow.bind(largeStore, "381003", "Large fixture", now),
      user.bind(owner, "owner", "+12025550181", now),
      user.bind(staff, "staff", "+12025550182", now),
      user.bind(stranger, "stranger", "+12025550183", now),
      member.bind(ownerMember, store, owner, "OWNER", "Owner", "owner", now),
      member.bind(staffMember, store, staff, "EMPLOYEE", "Staff", "staff", now),
      member.bind(strangerMember, otherStore, stranger, "OWNER", "Stranger", "stranger", now),
      member.bind(largeOwner, largeStore, owner, "OWNER", "Owner", "owner", now),
      db.prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?").bind(ownerMember, store),
      record.bind(
        recordId,
        store,
        staffMember,
        day,
        `${day}T20:15:00.000Z`,
        '=HYPERLINK("x")',
        1,
        owner,
        owner,
        now,
      ),
      record.bind(
        randomUUID(),
        store,
        ownerMember,
        day,
        `${day}T22:15:00.000Z`,
        "owner note",
        0,
        owner,
        owner,
        now,
      ),
      db
        .prepare(
          `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot, start_at,
        main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents, total_large_fee_wage_cents,
        created_by, updated_by, updated_at) VALUES (?, ?, ?, ?, 'America/New_York', '04:00', ?, 5000, 5000, 5000, 3000, 3000, ?, ?, ?)`,
        )
        .bind(pendingId, store, staffMember, day, `${day}T23:00:00.000Z`, owner, owner, now),
      db
        .prepare(
          `INSERT INTO work_record_service_snapshots (id, work_record_id, is_custom, name, short_name, amount_cents, duration_minutes, commission_bps,
        commission_source, wage_cents) VALUES (?, ?, 1, 'Massage', 'M', 10000, 60, 6000, 'GLOBAL', 6000)`,
        )
        .bind(randomUUID(), recordId),
      db
        .prepare(
          `INSERT INTO gift_card_sales (id, store_id, business_date, serial_number, serial_number_normalized, cash_cents, card_cents, amount_cents,
        operator_membership_id, created_by, updated_by, updated_at, face_value_cents) VALUES (?, ?, ?, '1001', '1001', 3000, 2000, 5000, ?, ?, ?, ?, 5000)`,
        )
        .bind(randomUUID(), store, day, ownerMember, owner, owner, now),
      db
        .prepare(
          `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
        VALUES (?, ?, ?, 1, '[]', '{}', ?)`,
        )
        .bind(randomUUID(), store, day, owner),
    ]);
  });
  afterAll(async () => {
    await dispose?.();
  });

  it("enforces session, membership and capability checks in the NAS order", async () => {
    for (const path of ["summary", "details", "analytics", "export.csv"]) {
      const anonymous = await request(path, null);
      expect(anonymous.status, path).toBe(401);
      expect(await anonymous.json()).toMatchObject({ code: "SESSION_REQUIRED" });
      const outsider = await request(path, "stranger");
      expect(outsider.status, path).toBe(403);
      expect(await outsider.json()).toMatchObject({ code: "ACTIVE_MEMBERSHIP_REQUIRED" });
      const invalid = await request(`${path}?dateFrom=2026-13-01`, "stranger");
      expect(invalid.status, path).toBe(400);
      expect(await invalid.json()).toMatchObject({ code: "VALIDATION_FAILED" });
    }
    const analytics = await request("analytics", "staff");
    expect(analytics.status).toBe(403);
    expect(await analytics.json()).toMatchObject({
      code: "HTTP_403",
      messageZh: "你没有执行此操作的权限",
    });
    for (const path of ["summary", "details", "export.csv"]) {
      const coworker = await request(`${path}?membershipIds=${ownerMember}`, "staff");
      expect(coworker.status).toBe(403);
      expect(await coworker.json()).toMatchObject({
        code: "FINANCE_READ_FORBIDDEN",
        messageZh: "普通员工只能查看自己的财务",
      });
      const foreign = await request(`${path}?membershipIds=${strangerMember}`);
      expect(foreign.status).toBe(400);
      expect(await foreign.json()).toMatchObject({
        code: "FINANCE_MEMBERSHIP_INVALID",
        messageZh: "筛选条件包含不属于该店的员工",
      });
      const reversed = await request(`${path}?dateFrom=2026-12-30`, "owner", {
        "X-Device-Time": now,
        "X-Device-Timezone": "America/New_York",
      });
      expect(reversed.status).toBe(400);
      expect(await reversed.json()).toMatchObject({
        code: "INVALID_DATE_RANGE",
        messageZh: "结束日期不能早于开始日期",
      });
    }
    const future = await request("analytics?dateTo=2026-12-31", "owner", {
      "X-Device-Time": now,
      "X-Device-Timezone": "America/New_York",
    });
    expect(future.status).toBe(400);
    expect(await future.json()).toMatchObject({
      code: "HTTP_400",
      messageZh: "请求内容不正确，请检查后重试",
    });
  });

  it("limits employees to their own records and keeps store gift card sales for managers", async () => {
    const own = await request(`details?dateFrom=${day}&dateTo=${day}`, "staff");
    expect(own.status).toBe(200);
    const mine = await own.json<{
      filters: { membershipIds: string[] };
      records: Row[];
      giftCardSales: Row[];
    }>();
    expect(mine.filters.membershipIds).toEqual([staffMember]);
    expect(mine.records.map((record) => record.id)).toEqual([pendingId, recordId]);
    expect(mine.giftCardSales).toEqual([]);
    const confirmed = mine.records[1]!;
    expect(confirmed).toMatchObject({
      businessDate: `${day}T00:00:00.000Z`,
      isHighlighted: true,
      handoffFromDrawer: null,
      cashServiceCents: 4000,
      selectedLargeFeeWageCents: 6000,
      selectedTipCents: 500,
      selectedEmployeeIncomeCents: 6500,
      hasCashAndNonCashPayment: true,
      employee: { id: staffMember, displayName: "Staff", role: "EMPLOYEE" },
      addonSnapshots: [],
      discountSnapshots: [],
      payment: null,
      serviceSnapshot: {
        workRecordId: recordId,
        isCustom: true,
        amountCents: 10000,
        priceOptionLabel: null,
      },
    });
    expect(Object.keys(confirmed.employee as object)).toEqual(["id", "displayName", "role"]);
    expect(Object.keys(confirmed).sort()).toEqual(
      [
        ...workRecordColumns.map((column) =>
          column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
        ),
        "selectedLargeFeeWageCents",
        "selectedTipCents",
        "selectedEmployeeIncomeCents",
        "hasCashAndNonCashPayment",
        "employee",
        "serviceSnapshot",
        "addonSnapshots",
        "discountSnapshots",
        "payment",
      ].sort(),
    );

    const all = await (
      await request(`details?dateFrom=${day}&dateTo=${day}&paymentMethod=CASH&amountType=TIP`)
    ).json<{ records: Row[]; giftCardSales: Row[] }>();
    expect(all.records).toHaveLength(2);
    expect(all.giftCardSales).toEqual([]);
    const sales = await (
      await request(`details?dateFrom=${day}&dateTo=${day}&paymentMethod=NON_CASH`)
    ).json<{ giftCardSales: Row[] }>();
    expect(sales.giftCardSales).toMatchObject([
      {
        isOnline: false,
        cashCents: 3000,
        cardCents: 2000,
        businessDate: `${day}T00:00:00.000Z`,
        operator: { id: ownerMember, displayName: "Owner", role: "OWNER" },
      },
    ]);

    const summary = await (
      await request(`summary?dateFrom=${day}&dateTo=${day}`)
    ).json<{ totals: Row; employees: Row[]; days: Row[] }>();
    expect(summary.employees.map((employee) => employee.membershipId)).toEqual([
      staffMember,
      ownerMember,
    ]);
    expect(summary.totals).toMatchObject({
      recordCount: 3,
      itemCount: 4,
      incompleteRecordCount: 1,
      giftCardSaleCount: 1,
      cashServiceCents: 8000,
      giftCardSalesAmountCents: 5000,
      averageRevenueDayCount: 1,
    });
    expect(summary.days).toMatchObject([
      { businessDate: day, recentClosedRevenue: { dayCount: 1 } },
    ]);
    expect(summary).not.toHaveProperty("personalIncome");

    // The employee's own month leaves out the wage of the record that still awaits payment.
    const month = await (
      await request(`summary?dateFrom=${day}&dateTo=${day}`, "staff")
    ).json<{ totals: Row; personalIncome: Row }>();
    expect(month.totals).toMatchObject({ employeeIncomeCents: 9500, incompleteRecordCount: 1 });
    expect(month.personalIncome).toEqual({
      largeFeeWageCents: 6000,
      tipCents: 500,
      handoffNetCents: 0,
      totalIncomeCents: 6500,
      days: [{ businessDate: day, totalIncomeCents: 6500 }],
    });
    const cash = await (
      await request(`summary?dateFrom=${day}&dateTo=${day}&paymentMethod=CASH`, "staff")
    ).json();
    expect(cash).not.toHaveProperty("personalIncome");
  });

  it("returns the compact view as the full view reduced to the details dialog's fields, in the same order", async () => {
    const pick = (row: Row, keys: readonly string[]) =>
      Object.fromEntries(keys.map((key) => [key, row[key]]));
    const reduce = (body: { filters: Row; records: Row[]; giftCardSales: Row[] }) => ({
      filters: body.filters,
      records: body.records.map((record) => ({
        ...pick(record, compactFinanceRecordFields),
        employee: record.employee,
        serviceSnapshot:
          record.serviceSnapshot && pick(record.serviceSnapshot as Row, ["shortName"]),
      })),
      giftCardSales: body.giftCardSales.map((sale) => ({
        ...pick(sale, compactFinanceGiftCardSaleFields),
        operator: sale.operator,
      })),
    });
    type Body = Parameters<typeof reduce>[0];
    const cases: (readonly [string, string])[] = [
      [`dateFrom=${day}&dateTo=${day}`, "staff"],
      [`dateFrom=2026-12-01&dateTo=2026-12-31&membershipIds=${staffMember}`, "owner"],
      ["dateFrom=2020-01-01&dateTo=2020-01-01", "owner"],
    ];
    for (const paymentMethod of ["ALL", "CASH", "NON_CASH"])
      for (const amountType of ["ALL", "SERVICE", "TIP"]) {
        for (const highlightFilter of ["ALL", "ONLY_HIGHLIGHTED", "EXCLUDE_HIGHLIGHTED"]) {
          cases.push([
            `dateFrom=${day}&dateTo=${day}&paymentMethod=${paymentMethod}&amountType=${amountType}&highlightFilter=${highlightFilter}`,
            "owner",
          ]);
        }
      }
    let compared = 0;
    for (const [query, uid] of cases) {
      const path = `details?${query}`;
      const full = await request(path, uid),
        explicit = await request(`${path}&view=full`, uid),
        compact = await request(`${path}&view=compact`, uid);
      expect([full.status, explicit.status, compact.status], path).toEqual([200, 200, 200]);
      const fullBody = await full.text();
      expect(await explicit.text(), path).toBe(fullBody);
      const reduced = await compact.json<Body>();
      expect(reduced, path).toEqual(reduce(JSON.parse(fullBody) as Body));
      compared += reduced.records.length + reduced.giftCardSales.length;
    }
    expect(compared).toBeGreaterThan(40);
    const sample = await (
      await request(`details?dateFrom=${day}&dateTo=${day}&view=compact`)
    ).json<Body>();
    expect(sample.records.map((record) => Object.keys(record).sort())).toEqual(
      sample.records.map(() =>
        [...compactFinanceRecordFields, "employee", "serviceSnapshot"].sort(),
      ),
    );
    expect(sample.records.map((record) => record.serviceSnapshot)).toEqual([
      null,
      null,
      { shortName: "M" },
    ]);
    expect(sample.giftCardSales.map((sale) => Object.keys(sale).sort())).toEqual([
      [...compactFinanceGiftCardSaleFields, "operator"].sort(),
    ]);
    const invalid = await request(`details?dateFrom=${day}&view=everything`, "stranger");
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      fieldErrors: { view: [expect.any(String)] },
    });
  }, 60_000);

  it("reads analytics hours, revenue and the weekday comparison from one row per date", async () => {
    const deviceTime = { "X-Device-Time": now, "X-Device-Timezone": "America/New_York" };
    type Analytics = {
      hasData: boolean;
      hours: { hour: number; count: number }[];
      days: { businessDate: string; count: number; hours: number[]; revenueCents: string | null }[];
      weekdayComparison: {
        hasData: boolean;
        days: {
          highlightedRevenueCents: string | null;
          nonHighlightedRevenueCents: string | null;
          revenueCents: string | null;
        }[];
      };
    };
    const read = async (filter: string) => {
      const response = await request(
        `analytics?dateFrom=${day}&dateTo=${day}${filter}`,
        "owner",
        deviceTime,
      );
      expect(response.status, filter).toBe(200);
      return response.json<Analytics>();
    };
    const all = await read("");
    // 20:15Z, 22:15Z and 23:00Z are 15:15, 17:15 and 18:00 in New York.
    expect(all.days).toMatchObject([{ businessDate: day, count: 3, revenueCents: "30000" }]);
    expect(
      all.days[0]!.hours.flatMap((count, hour) => (count ? [`${hour}:${count}`] : [])),
    ).toEqual(["15:1", "17:1", "18:1"]);
    expect(all.hours.filter((row) => row.count)).toEqual([
      { hour: 15, count: 1 },
      { hour: 17, count: 1 },
      { hour: 18, count: 1 },
    ]);
    expect(all.weekdayComparison).toMatchObject({
      hasData: true,
      days: [
        {
          highlightedRevenueCents: "10000",
          nonHighlightedRevenueCents: "20000",
          revenueCents: "30000",
        },
      ],
    });
    expect((await read("&highlightFilter=ONLY_HIGHLIGHTED")).days).toMatchObject([
      { count: 1, revenueCents: "10000" },
    ]);
    const excluded = await read("&highlightFilter=EXCLUDE_HIGHLIGHTED");
    expect(excluded.days).toMatchObject([{ count: 2, revenueCents: "20000" }]);
    // The comparison ignores the page filter.
    expect(excluded.weekdayComparison.days).toEqual(all.weekdayComparison.days);
    const before = await request(
      "analytics?dateFrom=2020-01-01&dateTo=2020-01-02",
      "owner",
      deviceTime,
    );
    expect(await before.json()).toMatchObject({
      hasData: false,
      weekdayComparison: { hasData: false },
      trends: null,
    });
  });

  it("exports the CSV with formula protection and the byte order mark", async () => {
    const response = await request(`export.csv?dateFrom=${day}&dateTo=${day}`, "staff");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="finance-export.csv"',
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder("utf-8", { ignoreBOM: true })
      .decode(bytes)
      .slice(1)
      .split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines[2]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[2]).toContain(
      `"100.00","0.00","100.00","40.00","60.00","","0.00","5.00","0.00","0.00","60.00","5.00","65.00","高亮","已确认"`,
    );
    expect(lines[1]).toContain(`"待结账"`);
    expect(lines[3]).toBe("");
    expect([csvCell(-5), csvCell(" @x"), csvCell("　=1"), csvCell('a"b'), csvCell(null)]).toEqual([
      `"'-5"`,
      `"' @x"`,
      `"'　=1"`,
      `"a""b"`,
      `""`,
    ]);
    const empty = await request("export.csv?dateFrom=2020-01-01&dateTo=2020-01-01");
    expect(
      new TextDecoder("utf-8", { ignoreBOM: true })
        .decode(await empty.arrayBuffer())
        .endsWith('"卖卡实际收款"\r\n\r\n'),
    ).toBe(true);
  });

  it("fails like the NAS JSON serializer for unsafe integers while the CSV still exports", async () => {
    await db
      .prepare("UPDATE work_records SET payment_difference_cents = 9007199254740993 WHERE id = ?")
      .bind(pendingId)
      .run();
    try {
      const details = await request(`details?dateFrom=${day}&dateTo=${day}`);
      expect(details.status).toBe(500);
      expect(await details.json()).toMatchObject({ code: "HTTP_500" });
      // NAS serializes only the fields a view returns, and the compact view leaves this one out.
      expect((await request(`details?dateFrom=${day}&dateTo=${day}&view=compact`)).status).toBe(
        200,
      );
      await db
        .prepare(
          "UPDATE work_records SET customer_total_paid_cents = 9007199254740993 WHERE id = ?",
        )
        .bind(pendingId)
        .run();
      const compact = await request(`details?dateFrom=${day}&dateTo=${day}&view=compact`);
      expect(compact.status).toBe(500);
      expect(await compact.json()).toMatchObject({ code: "HTTP_500" });
      expect((await request(`export.csv?dateFrom=${day}&dateTo=${day}`)).status).toBe(200);
      expect((await request(`summary?dateFrom=${day}&dateTo=${day}`)).status).toBe(200);
    } finally {
      await db
        .prepare(
          "UPDATE work_records SET payment_difference_cents = NULL, customer_total_paid_cents = NULL WHERE id = ?",
        )
        .bind(pendingId)
        .run();
    }
  });

  it("keeps its JSON column lists in step with the D1 schema", async () => {
    const columns = async (table: string) =>
      (
        await db
          .prepare("SELECT name FROM pragma_table_info(?)")
          .bind(table)
          .all<{ name: string }>()
      ).results
        .map((row) => row.name)
        .sort();
    expect([...workRecordColumns].sort()).toEqual(await columns("work_records"));
    expect([...giftCardSaleColumns].sort()).toEqual(await columns("gift_card_sales"));
    for (const [table, { columns: listed }] of Object.entries(snapshotTables))
      expect([...listed].sort(), table).toEqual(await columns(table));
  });

  it("answers each route with a few D1 round trips and little Worker CPU on a large history", async () => {
    // Two years with 30 services a day, every day closed, a few gift card sales and lost customers.
    await db
      .prepare(
        `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, store_timezone_snapshot, business_cutoff_snapshot,
        start_at, status, main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents, total_large_fee_wage_cents,
        cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents, card_tip_cents, gift_card_tip_cents, total_tip_cents,
        actual_service_collected_cents, customer_total_paid_cents, employee_total_income_cents, cash_allocated_service_wage_cents,
        cash_acquired_service_wage_cents, cash_wage_shortfall_cents, is_highlighted, created_by, updated_by, updated_at)
      WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 21899)
      SELECT lower(hex(randomblob(16))), ?1, ?2, date('2024-12-01', '+' || (i / 30) || ' days'), 'America/New_York', '04:00',
        date('2024-12-01', '+' || (i / 30) || ' days') || 'T' || printf('%02d:%02d:00.000Z', 14 + i % 10, i % 60), 'CONFIRMED',
        9000 + i % 1000, 9000 + i % 1000, 9000 + i % 1000, 5400, 5400, 9000 + i % 1000, 0, 0, i % 300, 100, 0, i % 300 + 100,
        9000 + i % 1000, 9000 + i % 1000 + i % 300 + 100, 5500 + i % 300, 5400, 5400, 0, i % 4 = 0, ?3, ?3, ?4 FROM n`,
      )
      .bind(largeStore, largeOwner, owner, now)
      .run();
    await db
      .prepare(
        `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, warning_snapshot_json, totals_snapshot_json, closed_by)
      WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 729)
      SELECT lower(hex(randomblob(16))), ?1, date('2024-12-01', '+' || i || ' days'), 1, '[]', '{}', ?2 FROM n`,
      )
      .bind(largeStore, owner)
      .run();
    const deviceTime = {
      "X-Device-Time": "2026-12-01T18:00:00.000Z",
      "X-Device-Timezone": "America/New_York",
    };
    const measure = async (path: string) => {
      await request(path, "owner", deviceTime, largeStore);
      queries = 0;
      waited = 0;
      rows = 0;
      const start = performance.now();
      const response = await request(path, "owner", deviceTime, largeStore);
      const body = await response.arrayBuffer();
      const total = performance.now() - start;
      expect(response.status, path).toBe(200);
      // The local proxy serializes statements in Node, so `otherMs` overstates Worker CPU; compare it with the empty-range baseline.
      return {
        path,
        queries,
        rows,
        otherMs: Math.round(total - waited),
        d1Ms: Math.round(waited),
        bytes: body.byteLength,
      };
    };
    const results = [
      await measure("summary?dateFrom=2020-01-01&dateTo=2020-01-01"),
      await measure("analytics"),
      await measure(
        "analytics?dateFrom=2026-10-01&dateTo=2026-11-30&highlightFilter=EXCLUDE_HIGHLIGHTED",
      ),
      await measure("summary?dateFrom=2025-12-01&dateTo=2026-11-30"),
      await measure(`summary?dateFrom=2026-11-01&dateTo=2026-11-30&membershipIds=${largeOwner}`),
      await measure("details?dateFrom=2026-11-01&dateTo=2026-11-30"),
      await measure("export.csv?dateFrom=2026-11-01&dateTo=2026-11-30"),
      await measure("details?dateFrom=2026-11-01&dateTo=2026-11-30&view=compact"),
    ];
    process.stderr.write(`finance query load: ${JSON.stringify(results)}\n`);
    for (const result of results) {
      // Identity, membership and session lookups plus at most two batches.
      expect(result.queries, result.path).toBeLessThanOrEqual(
        result.path.startsWith("analytics") ? 5 : 4,
      );
    }
    // Whole-history analytics reads one row per calendar date (759 here) plus the trend groups, not one per date and hour.
    expect(results[1]!.rows).toBeLessThan(900);
    // The finance page's month of details: the bytes D1 encodes and the Worker decodes and sends set its CPU.
    const bytes = (path: string) => results.find((result) => result.path === path)!.bytes;
    const details = "details?dateFrom=2026-11-01&dateTo=2026-11-30";
    expect(bytes(`${details}&view=compact`)).toBeLessThan(bytes(details) / 2);
  }, 60_000);
});
