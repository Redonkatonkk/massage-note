import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy, unstable_dev, type Unstable_DevWorker } from "wrangler";
import { closingJobsForWindow } from "../src/closing-scheduler.mts";
import type { commitCommand } from "../src/command-transaction.ts";
import { applyD1Migrations } from "./fixtures/d1-migrations.ts";

describe("closing schedule in store time", () => {
  it("plans the local closing across UTC midnight and changes both UTC offsets for New York", () => {
    const stores = [
      { storeId: "eastern", timezone: "America/New_York" },
      { storeId: "western", timezone: "America/Los_Angeles" },
      { storeId: "india", timezone: "Asia/Kolkata" },
    ];
    const job = (date: string) => closingJobsForWindow(stores, Date.parse(date));
    expect(job("2025-01-18T04:25:00Z")).toMatchObject([
      { storeId: "eastern", date: "2025-01-17", startsAt: Date.parse("2025-01-18T04:30:00Z") },
    ]);
    expect(job("2025-07-18T03:25:00Z")).toMatchObject([
      { storeId: "eastern", date: "2025-07-17", startsAt: Date.parse("2025-07-18T03:30:00Z") },
    ]);
    expect(job("2025-07-18T03:31:00Z")).toEqual([]);
    expect(job("2025-07-18T17:55:00Z")).toMatchObject([
      { storeId: "india", date: "2025-07-18", startsAt: Date.parse("2025-07-18T18:00:00Z") },
    ]);
  });
});

const entry = fileURLToPath(new URL("./fixtures/closing-scheduler-runtime.mts", import.meta.url));
type Database = Parameters<typeof commitCommand>[0];
let runtime: Unstable_DevWorker | undefined;
let directory: string | undefined;
const businessDay = "2025-01-17";

async function seed(database: Database) {
  const now = "2025-01-17T20:00:00.000Z";
  const stores = [
    { code: "612001", timezone: "America/New_York", owner: "ACTIVE", work: "confirmed" },
    { code: "612002", timezone: "America/New_York", owner: "ACTIVE", work: "pending" },
    { code: "612003", timezone: "America/New_York", owner: "DISABLED", work: null },
    { code: "612004", timezone: "America/Los_Angeles", owner: "ACTIVE", work: null },
    { code: "612005", timezone: "America/New_York", owner: "ACTIVE", work: null },
  ];
  const statements = [
    database.prepare("UPDATE application_write_control SET enabled = 1 WHERE id = 1"),
  ];
  for (const [index, fixture] of stores.entries()) {
    const storeId = randomUUID(),
      ownerId = randomUUID(),
      ownerMembership = randomUUID(),
      employee = randomUUID();
    statements.push(
      database
        .prepare(
          "INSERT INTO users (id, firebase_uid, phone_e164, status, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(ownerId, `closing-owner-${index}`, `+1202555011${index}`, fixture.owner, now),
      database
        .prepare(
          `INSERT INTO stores (id, store_code, name, timezone, business_cutoff_local, global_commission_bps, status, updated_at)
        VALUES (?, ?, 'Scheduled closing test', ?, '22:00', 6000, 'ACTIVE', ?)`,
        )
        .bind(storeId, fixture.code, fixture.timezone, now),
      database
        .prepare(
          `INSERT INTO store_memberships (id, store_id, user_id, role, display_name, display_name_normalized, updated_at)
        VALUES (?, ?, ?, 'OWNER', 'Owner', 'owner', ?)`,
        )
        .bind(ownerMembership, storeId, ownerId, now),
      database
        .prepare("UPDATE stores SET owner_membership_id = ? WHERE id = ?")
        .bind(ownerMembership, storeId),
    );
    if (fixture.work) {
      statements.push(
        database
          .prepare(
            `INSERT INTO store_memberships (id, store_id, role, display_name, display_name_normalized, updated_at,
          closing_delivery_enabled, closing_delivery_phone_e164)
          VALUES (?, ?, 'EMPLOYEE', 'Closing Staff', 'closing staff', ?, 1, '+12025550118')`,
          )
          .bind(employee, storeId, now),
      );
    }
    if (fixture.work === "confirmed") {
      statements.push(
        database
          .prepare(
            `INSERT INTO work_records (id, store_id, employee_membership_id, business_date,
        start_at, end_at, store_timezone_snapshot, business_cutoff_snapshot, status, actual_duration_minutes,
        main_service_amount_cents, gross_fee_base_cents, discounted_fee_performance_cents, main_service_wage_cents, total_large_fee_wage_cents,
        cash_service_cents, card_service_cents, gift_card_service_cents, cash_tip_cents, card_tip_cents, gift_card_tip_cents, total_tip_cents,
        actual_service_collected_cents, payment_difference_cents, customer_total_paid_cents, employee_total_income_cents,
        cash_allocated_service_wage_cents, cash_acquired_service_wage_cents, cash_wage_shortfall_cents, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, '22:00', 'CONFIRMED', 60, 10000, 10000, 10000, 6000, 6000, 0, 10000, 0, 0, 200, 0, 200,
          10000, 0, 10200, 6200, 0, 0, 0, ?, ?, ?)`,
          )
          .bind(
            randomUUID(),
            storeId,
            employee,
            businessDay,
            now,
            "2025-01-17T21:00:00.000Z",
            fixture.timezone,
            ownerId,
            ownerId,
            now,
          ),
      );
    }
    if (fixture.work === "pending") {
      statements.push(
        database
          .prepare(
            `INSERT INTO work_records (id, store_id, employee_membership_id, business_date, start_at,
        store_timezone_snapshot, business_cutoff_snapshot, status, main_service_amount_cents, gross_fee_base_cents,
        discounted_fee_performance_cents, main_service_wage_cents, total_large_fee_wage_cents, created_by, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, '22:00', 'PENDING_PAYMENT', 10000, 10000, 10000, 6000, 6000, ?, ?, ?)`,
          )
          .bind(
            randomUUID(),
            storeId,
            employee,
            businessDay,
            now,
            fixture.timezone,
            ownerId,
            ownerId,
            now,
          ),
      );
    }
    if (fixture.code === "612005") {
      statements.push(
        database
          .prepare(
            `INSERT INTO business_day_closings (id, store_id, business_date, cycle_no, status, closed_by,
        warning_snapshot_json, totals_snapshot_json, cancelled_by, cancelled_at)
        VALUES (?, ?, ?, 1, 'CANCELLED', ?, '[]', '{}', ?, ?)`,
          )
          .bind(randomUUID(), storeId, businessDay, ownerId, ownerId, now),
      );
    }
  }
  await database.batch(statements);
}

describe("closing alarm in workerd", () => {
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "massage-note-closing-runtime-"));
    const config = join(directory, "wrangler.json");
    const persist = join(directory, "storage");
    await writeFile(
      config,
      JSON.stringify({
        name: "massage-note-closing-fixture",
        main: entry,
        compatibility_date: "2026-12-15",
        d1_databases: [
          {
            binding: "DB",
            database_name: "test-closing",
            database_id: "00000000-0000-4000-8000-000000000004",
          },
        ],
        durable_objects: {
          bindings: [{ name: "CLOSING_SCHEDULER", class_name: "FixtureClosingScheduler" }],
        },
        migrations: [{ tag: "v1", new_sqlite_classes: ["FixtureClosingScheduler"] }],
        send_metrics: false,
      }),
    );
    const platform = await getPlatformProxy<{ DB: Database }>({
      configPath: config,
      persist: { path: join(persist, "v3") },
      envFiles: [],
      remoteBindings: false,
    });
    try {
      await applyD1Migrations(platform.env.DB);
      await seed(platform.env.DB);
    } finally {
      await platform.dispose();
    }
    runtime = await unstable_dev(entry, {
      config,
      persist: true,
      persistTo: persist,
      local: true,
      envFiles: [],
      ip: "127.0.0.1",
      logLevel: "error",
      experimental: {
        disableExperimentalWarning: true,
        disableDevRegistry: true,
        watch: false,
        showInteractiveDevSession: false,
        forceLocal: true,
      },
    });
  }, 20_000);

  afterAll(async () => {
    await runtime?.stop();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("runs only the eligible store, saves the scheduler receipt and queues the employee statement once", async () => {
    const plans = await Promise.all([1, 2].map(() => runtime!.fetch("/plan", { method: "POST" })));
    expect(plans.map((response) => response.status)).toEqual([204, 204]);
    const result = await vi.waitFor(
      async () => {
        const data = await (
          await runtime!.fetch("/result")
        ).json<{
          closings: unknown[];
          deliveries: { snapshot_json: string }[];
          receipts: unknown[];
          audit: unknown[];
        }>();
        expect(data.closings).toEqual([
          {
            store_code: "612001",
            business_date: businessDay,
            cycle_no: 1,
            status: "CLOSED",
            is_forced: 0,
          },
          {
            store_code: "612005",
            business_date: businessDay,
            cycle_no: 1,
            status: "CANCELLED",
            is_forced: 0,
          },
        ]);
        return data;
      },
      { timeout: 5000, interval: 50 },
    );
    expect(result.receipts).toEqual([
      {
        key: `automatic-closing:${businessDay}`,
        route: "/api/v1/stores/:storeId/closings/:date",
        status: "COMPLETED",
      },
    ]);
    expect(result.deliveries).toHaveLength(1);
    expect(result.deliveries[0]).toMatchObject({
      kind: "INITIAL",
      status: "QUEUED",
      business_date: businessDay,
    });
    expect(JSON.parse(result.deliveries[0]!.snapshot_json)).toMatchObject({
      isClosed: true,
      businessDate: businessDay,
      employee: { confirmedIncomeCents: 6200 },
    });
    expect(result.audit).toEqual([
      { action: "business_day.closed", source: "scheduler" },
      { action: "employee_closing.delivery_queued", source: "scheduler" },
    ]);
    expect((await runtime!.fetch("/plan", { method: "POST" })).status).toBe(204);
    expect(await (await runtime!.fetch("/result")).json()).toEqual(result);
  });
});
