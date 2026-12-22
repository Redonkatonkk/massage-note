import { activeMembership, type StoreScope } from "./store-scope.mts";

interface LiveConnection {
  id: string;
  role: string;
  actorId: string;
  firebaseUid: string;
  storeId: string;
  authTime: number;
  expiresAt: number;
  revision: number;
}

interface StoreHead {
  revision: number | null;
  entityType: string | null;
  businessDate: string | null;
  eventId: string | null;
}

const headFields =
  "h.revision, h.entity_type AS entityType, h.business_date AS businessDate, h.event_id AS eventId";
const subscriberWindow = 300_000;
// Every frame carries the store's committed revision. A page that reconnects with the revision it last saw, as it does
// every five minutes to verify its session, receives `store.synced` instead of a resync and keeps its data, so an idle
// open page does not reload the board's payroll and cash history twelve times an hour.
const resync = (revision: number) => ({
  type: "store.changed",
  data: { reason: "resync", revision },
});
const ping = "ping";
const pong = "pong";

class InvalidConnection extends Error {}

export class StoreRealtime {
  private pending?: Promise<void>;
  private refreshRequested = false;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: { DB: D1Database },
  ) {
    this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair(ping, pong));
  }

  async fetch(request: Request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/refresh" && request.method === "POST") {
      await this.refresh();
      return new Response(null, { status: 204 });
    }
    if (pathname !== "/subscribe" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return new Response(null, { status: 404 });
    const scope = JSON.parse(request.headers.get("X-Massage-Store-Scope") ?? "null") as
      (StoreScope & { authTime: number; expiresAt: number }) | null;
    if (!scope || !Number.isFinite(scope.authTime) || !Number.isFinite(scope.expiresAt))
      return new Response(null, { status: 403 });
    const expiresAt = Math.min(scope.expiresAt * 1000, Date.now() + subscriberWindow);
    const knownHeader = request.headers.get("X-Massage-Known-Revision");
    const known =
      knownHeader !== null && /^\d{1,15}$/.test(knownHeader) ? Number(knownHeader) : null;
    try {
      const head = await this.env.DB.prepare(
        `SELECT ${headFields}
        FROM store_memberships m JOIN stores s ON s.id = m.store_id JOIN users u ON u.id = m.user_id
        LEFT JOIN realtime_store_heads h ON h.store_id = s.id LEFT JOIN realtime_user_revocations r ON r.user_id = u.id
        WHERE s.id = ? AND m.id = ? AND m.role = ? AND u.id = ? AND u.firebase_uid = ? AND ${activeMembership}
          AND ? > COALESCE(r.revoked_at_seconds, 0)`,
      )
        .bind(scope.storeId, scope.id, scope.role, scope.actorId, scope.firebaseUid, scope.authTime)
        .first<StoreHead>();
      if (!head) throw new InvalidConnection();
      const pair = new WebSocketPair();
      const [client, server] = [pair[0], pair[1]];
      const { id, role, actorId, firebaseUid, storeId, authTime } = scope;
      this.state.acceptWebSocket(server);
      const revision = head.revision ?? 0;
      server.serializeAttachment({
        id,
        role,
        actorId,
        firebaseUid,
        storeId,
        authTime,
        expiresAt,
        revision,
      } satisfies LiveConnection);
      server.send(
        JSON.stringify(
          known === revision ? { type: "store.synced", data: { revision } } : resync(revision),
        ),
      );
      // Catch a commit between the initial database read and registering the socket.
      this.state.waitUntil(this.refresh().catch(() => undefined));
      return new Response(null, { status: 101, webSocket: client });
    } catch (error) {
      if (error instanceof InvalidConnection) return new Response(null, { status: 403 });
      throw error;
    }
  }

  webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Read-only connection");
  }

  webSocketClose(socket: WebSocket, code: number, reason: string) {
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code))
      socket.close(code, reason);
    else socket.close();
  }

  /**
   * Watchdog for a lost wake-up. It reads only the store's committed revision and pushes when a socket is behind; the full
   * authorization check runs with each push and each five-minute reconnect, not every 30 seconds while pages sit open.
   */
  async alarm() {
    const alive = this.liveConnections(Date.now());
    if (!alive.length) return;
    await this.state.storage.setAlarm(Date.now() + this.repairDelay());
    const head = await this.env.DB.prepare(
      "SELECT revision FROM realtime_store_heads WHERE store_id = ?",
    )
      .bind(alive[0]!.data.storeId)
      .first<{ revision: number }>();
    const revision = head?.revision ?? 0;
    if (alive.some(({ data }) => data.revision !== revision)) await this.refresh();
  }

  /** Open sockets whose session window has not ended; expired ones are closed so the page reconnects and re-verifies. */
  private liveConnections(now: number) {
    return this.state
      .getWebSockets()
      .filter((socket) => socket.readyState === WebSocket.OPEN)
      .flatMap((socket) => {
        const data = socket.deserializeAttachment() as LiveConnection | null;
        if (!data || data.expiresAt <= now) {
          socket.close(1001, "Reconnect to verify session");
          return [];
        }
        return [{ socket, data }];
      });
  }

  protected repairDelay() {
    return 30_000;
  }

  private refresh(): Promise<void> {
    this.refreshRequested = true;
    this.pending ??= this.broadcastPending().finally(() => {
      delete this.pending;
    });
    return this.pending;
  }

  private async broadcastPending() {
    while (this.refreshRequested) {
      this.refreshRequested = false;
      await this.broadcast();
    }
  }

  private async broadcast() {
    const now = Date.now();
    const alive = this.liveConnections(now);
    if (!alive.length) return;
    const storeId = alive[0]!.data.storeId;
    // Read authorizations and the committed head in one D1 snapshot.
    type SessionMember = Pick<
      LiveConnection,
      "id" | "role" | "actorId" | "firebaseUid" | "authTime"
    >;
    const memberKey = (data: SessionMember) =>
      JSON.stringify([data.id, data.role, data.actorId, data.firebaseUid, data.authTime]);
    const unique = new Map(alive.map(({ data }) => [memberKey(data), data]));
    // Keep the watchdog armed even if D1 is briefly unavailable during a push.
    const alarm = await this.state.storage.getAlarm();
    if (alarm === null) await this.state.storage.setAlarm(now + this.repairDelay());
    const rows = await this.env.DB.prepare(
      `WITH known AS (
      SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.role') AS role,
        json_extract(value, '$.actorId') AS actorId, json_extract(value, '$.firebaseUid') AS firebaseUid, json_extract(value, '$.authTime') AS authTime
        FROM json_each(?)
    ) SELECT k.*, ${headFields}
    FROM known k JOIN store_memberships m ON m.id = k.id AND m.role = k.role
    JOIN stores s ON s.id = m.store_id JOIN users u ON u.id = k.actorId AND u.id = m.user_id AND u.firebase_uid = k.firebaseUid
    LEFT JOIN realtime_store_heads h ON h.store_id = s.id LEFT JOIN realtime_user_revocations r ON r.user_id = u.id
    WHERE s.id = ? AND ${activeMembership} AND k.authTime > COALESCE(r.revoked_at_seconds, 0)`,
    )
      .bind(JSON.stringify([...unique.values()]), storeId)
      .all<SessionMember & StoreHead>();
    const eligible = new Map(rows.results.map((row) => [memberKey(row), row]));
    for (const { socket, data } of alive) {
      const head = eligible.get(memberKey(data));
      if (!head) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "session.ended" }));
          socket.close(4403, "Store membership changed");
        }
        continue;
      }
      const revision = head.revision ?? 0;
      if (revision === data.revision) continue;
      const message =
        revision === data.revision + 1 && head.entityType && head.eventId
          ? {
              id: head.eventId,
              type: "store.changed",
              data: { entityType: head.entityType, businessDate: head.businessDate, revision },
            }
          : resync(revision);
      if (socket.readyState !== WebSocket.OPEN) continue;
      try {
        socket.send(JSON.stringify(message));
        socket.serializeAttachment({ ...data, revision });
      } catch {
        socket.close(1011, "Reconnect to refresh");
      }
    }
  }
}
