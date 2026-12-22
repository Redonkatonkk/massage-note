import { DispatchScheduler, scheduleDispatchSms } from "../../src/dispatch-scheduler.mts";
import worker from "../../src/worker.ts";
export { DispatchScheduler };

type WorkerEnv = Parameters<typeof worker.fetch>[1];

export default {
  async fetch(request, env, execution) {
    const path = new URL(request.url).pathname;
    if (path === "/plan" && request.method === "POST") {
      await scheduleDispatchSms(env.DISPATCH_SCHEDULER);
      return new Response(null, { status: 204 });
    }
    if (path === "/result") {
      const [queued, weekly, audit] = await env.DB.batch([
        env.DB
          .prepare(`SELECT s.store_code, d.id, d.target_date, d.status, d.body, d.last_error_code, d.recipient_phone_e164,
          d.dispatch_started_at, d.lease_token FROM dispatch_sms_deliveries d JOIN stores s ON s.id = d.store_id ORDER BY s.store_code, d.target_date`),
        env.DB
          .prepare(`SELECT s.store_code, b.business_date, b.version, b.ranking_explanation FROM daily_boards b
          JOIN stores s ON s.id = b.store_id WHERE b.weekly_dispatch_applied_at IS NOT NULL ORDER BY s.store_code, b.business_date`),
        env.DB
          .prepare(`SELECT s.store_code, a.source, a.actor_user_id, a.actor_membership_id, a.action FROM audit_logs a
          JOIN stores s ON s.id = a.store_id ORDER BY s.store_code, a.action`),
      ]);
      return Response.json({
        queued: queued!.results,
        weekly: weekly!.results,
        audit: audit!.results,
      });
    }
    if (path === "/fault" && request.method === "DELETE") {
      await env.DB.prepare("DROP TRIGGER fixture_reject_dispatch_insert").run();
      return new Response(null, { status: 204 });
    }
    if (path === "/writes" && request.method === "POST") {
      const enabled = new URL(request.url).searchParams.get("enabled") === "1";
      await env.DB.prepare(
        "UPDATE application_write_control SET enabled = ?, epoch = epoch + 1 WHERE id = 1",
      )
        .bind(Number(enabled))
        .run();
      return new Response(null, { status: 204 });
    }
    if (path.startsWith("/api/v1/dispatch-sms-agent/")) {
      const limiter = {
        getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
      } as unknown as WorkerEnv["RATE_LIMIT"];
      return worker.fetch(request, { ...env, RATE_LIMIT: limiter }, execution);
    }
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<WorkerEnv>;
