import { ClosingScheduler, scheduleClosings } from "../../src/closing-scheduler.mts";

export class FixtureClosingScheduler extends ClosingScheduler {
  protected override now() {
    return Date.parse("2025-01-18T04:30:50.000Z");
  }
}

interface Environment {
  DB: D1Database;
  CLOSING_SCHEDULER: DurableObjectNamespace;
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/plan" && request.method === "POST") {
      await scheduleClosings(env.CLOSING_SCHEDULER);
      return new Response(null, { status: 204 });
    }
    if (path === "/result") {
      const [closings, deliveries, receipts, audit] = await env.DB.batch([
        env.DB
          .prepare(`SELECT s.store_code, b.business_date, b.cycle_no, b.status, b.is_forced FROM business_day_closings b
          JOIN stores s ON s.id = b.store_id ORDER BY s.store_code`),
        env.DB.prepare(
          `SELECT kind, status, business_date, snapshot_json FROM employee_closing_deliveries ORDER BY id`,
        ),
        env.DB.prepare("SELECT key, route, status FROM idempotency_requests ORDER BY id"),
        env.DB.prepare("SELECT source, action FROM audit_logs ORDER BY action"),
      ]);
      return Response.json({
        closings: closings!.results,
        deliveries: deliveries!.results,
        receipts: receipts!.results,
        audit: audit!.results,
      });
    }
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Environment>;
