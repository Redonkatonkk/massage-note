import { uuidSchema } from "../../../packages/contracts/src/common.ts";
import { ApiHttpError, nativeClient, validate, type ApiContext } from "./api-http.mts";
import { verifiedIdentity } from "./identity-d1.mts";
import { currentStoreScope, activeMembershipRequired } from "./store-scope.mts";

const encoder = new TextEncoder();

export async function notifyRealtime(namespace: DurableObjectNamespace, storeId: string) {
  // The following alarm polls the committed position if a wake-up is lost.
  await namespace
    .getByName(storeId)
    .fetch("https://realtime.internal/refresh", { method: "POST" })
    .catch(() => undefined);
}

export async function storeRealtime(context: ApiContext) {
  const { request } = context;
  const upgrade = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
  const origin = request.headers.get("Origin");
  // A browser's WebSocket cannot carry custom headers, so only the native App sends X-Massage-Note-Client here; its
  // session comes from Authorization alone (never a cookie), so it connects without an Origin.
  if (
    !nativeClient(request) &&
    ((upgrade && !origin) ||
      (origin && origin !== new URL(request.url).origin) ||
      request.headers.get("Sec-Fetch-Site") === "cross-site")
  ) {
    throw new ApiHttpError(403, "CSRF_ORIGIN_REJECTED", "请求来源不受信任，请刷新页面后重试");
  }
  const identity = await verifiedIdentity(context);
  const scope = await currentStoreScope(context, identity);
  const lastEvent = request.headers.get("Last-Event-ID");
  if (!upgrade && lastEvent) validate(uuidSchema.safeParse(lastEvent));
  // The revision the page last saw; an unchanged store answers `store.synced` and the page keeps its data.
  const known = new URL(request.url).searchParams.get("revision");
  if (!context.realtime) throw new ApiHttpError(503, "REALTIME_UNAVAILABLE", "实时同步暂时不可用");
  const response = await context.realtime
    .getByName(scope.storeId)
    .fetch("https://realtime.internal/subscribe", {
      headers: {
        Upgrade: "websocket",
        "X-Massage-Store-Scope": JSON.stringify({
          ...scope,
          authTime: identity.authTime,
          expiresAt: identity.expiresAt,
        }),
        ...(known !== null && /^\d{1,15}$/.test(known) && { "X-Massage-Known-Revision": known }),
      },
    });
  if (response.status === 403) activeMembershipRequired();
  const socket = response.webSocket;
  if (!socket || response.status !== 101)
    throw new ApiHttpError(503, "REALTIME_UNAVAILABLE", "实时同步暂时不可用");
  return upgrade ? response : bridgeSocket(socket, request.signal);
}

function bridgeSocket(socket: WebSocket, signal: AbortSignal) {
  let stop: (() => void) | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let bufferLost = false;
      const line = (type: string, data: object, id?: string) => {
        if (controller.desiredSize === null || controller.desiredSize <= 0) {
          if (type === "store.changed") bufferLost = true;
          return;
        }
        if (bufferLost) {
          bufferLost = false;
          controller.enqueue(
            encoder.encode('retry: 3000\nevent: store.changed\ndata: {"reason":"resync"}\n\n'),
          );
          return;
        }
        controller.enqueue(
          encoder.encode(
            `${id ? `id: ${id}\n` : ""}retry: 3000\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`,
          ),
        );
      };
      const heartbeat = () => line("heartbeat", { serverTime: new Date().toISOString() });
      const timer = setInterval(heartbeat, 2_000);
      stop = () => {
        if (!stop) return;
        stop = undefined;
        clearInterval(timer);
        signal.removeEventListener("abort", cleanup);
        if (socket.readyState === WebSocket.OPEN) socket.close(1000, "SSE disconnected");
        try {
          controller.close();
        } catch {
          /* The reader can cancel first. */
        }
      };
      const cleanup = () => stop?.();
      socket.addEventListener("message", (event) => {
        if (!stop || typeof event.data !== "string") return;
        const frame = JSON.parse(event.data) as { type: string; data: object; id?: string };
        if (frame.type === "session.ended") {
          cleanup();
          return;
        }
        line(frame.type, frame.data, frame.id);
      });
      socket.addEventListener("close", cleanup);
      socket.addEventListener("error", cleanup);
      signal.addEventListener("abort", cleanup, { once: true });
      socket.accept();
      if (signal.aborted) cleanup();
    },
    cancel() {
      stop?.();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
