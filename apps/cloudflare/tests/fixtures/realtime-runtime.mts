import worker from "../../src/worker.ts";
import { StoreRealtime } from "../../src/realtime-room.mts";

export class FixtureRealtime extends StoreRealtime {
  protected override repairDelay() {
    return 500;
  }
}

type Environment = Parameters<typeof worker.fetch>[1] & { REALTIME: DurableObjectNamespace };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/fixture/commit" && request.method === "POST") {
      const input = await request.json<{
        storeId: string;
        dates: string[];
        notify?: boolean;
        revokeMembership?: string;
        rollback?: boolean;
      }>();
      const statements = input.dates.map((date) =>
        env.DB.prepare(
          `INSERT INTO domain_outbox
        (store_id, topic, aggregate_type, aggregate_id, payload_json, created_at)
        VALUES (?, 'store.changed', 'work_record', ?, ?, ?)`,
        ).bind(
          input.storeId,
          crypto.randomUUID(),
          JSON.stringify({ entityType: "work_record", businessDate: date, private: "test amount" }),
          `${date}T00:00:00.000Z`,
        ),
      );
      if (input.revokeMembership)
        statements.unshift(
          env.DB.prepare(
            "UPDATE store_memberships SET status = 'INACTIVE' WHERE store_id = ? AND id = ?",
          ).bind(input.storeId, input.revokeMembership),
        );
      if (input.rollback)
        statements.push(
          env.DB.prepare("INSERT INTO command_preconditions (kind, ok) VALUES ('version', 0)"),
        );
      try {
        if (statements.length) await env.DB.batch(statements);
      } catch (error) {
        if (input.rollback && String(error).includes("VERSION_CHANGED"))
          return new Response(null, { status: 409 });
        throw error;
      }
      if (input.notify) {
        const result = await env.REALTIME.getByName(input.storeId).fetch(
          "https://realtime.internal/refresh",
          { method: "POST" },
        );
        if (!result.ok) return result;
      }
      const revision = await env.DB.prepare(
        "SELECT revision FROM realtime_store_heads WHERE store_id = ?",
      )
        .bind(input.storeId)
        .first("revision");
      return Response.json({ revision });
    }
    const path = url.pathname;
    const headers = new Headers(request.headers);
    if (path.startsWith("/fixture/socket/")) {
      url.pathname = path.replace("/fixture/socket/", "/api/v1/stores/") + "/events";
      // `native=1` connects as the iOS App: its bearer session and client header instead of the cookie; `origin=none` sends no Origin.
      if (url.searchParams.get("native") === "1") {
        headers.set("X-Massage-Note-Client", "ios/1.0.0");
        headers.set("Authorization", `Bearer ${url.searchParams.get("user")}`);
      } else {
        headers.set("Cookie", `massage_note_session=${url.searchParams.get("user")}`);
      }
      const origin = url.searchParams.get("origin");
      if (origin === "none") headers.delete("Origin");
      else headers.set("Origin", origin ?? url.origin);
      const revision = url.searchParams.get("revision");
      url.search = revision === null ? "" : `?revision=${revision}`;
    }
    const auth = {
      getByName: () => ({
        fetch: async (_path: string, init: RequestInit) => {
          const { value } = JSON.parse(init.body as string) as { value: string };
          return Response.json({
            uid: value,
            authTime: Math.floor(Date.now() / 1000) - 30,
            expiresAt: Math.floor(Date.now() / 1000) + 600,
          });
        },
      }),
    };
    return worker.fetch(
      new Request(url, {
        method: request.method,
        headers,
        body: request.body,
        signal: request.signal,
      }),
      {
        ...env,
        AUTH_PROCESSOR: auth as unknown as DurableObjectNamespace,
        RATE_LIMIT: {
          getByName: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
        } as unknown as DurableObjectNamespace,
      },
      ctx,
    );
  },
} satisfies ExportedHandler<Environment>;
