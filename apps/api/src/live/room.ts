// Live updates: one LiveRoom per conversation ("conv:<id>") plus one for the admin inbox ("admin").
// A doorbell, not a data pipe: it only says "changed", and browsers refetch through the GET routes
// that already check who they are. So the room never holds a message and can't leak one.
import { DurableObject } from "cloudflare:workers";
import type { LiveEvent } from "../contract";
import { apiError, sameOrigin } from "../lib/http";
import { log } from "../lib/log";

const CHANGED = JSON.stringify({ type: "changed" } satisfies LiveEvent);

export class LiveRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime without waking this object, so idle keep-alives cost no duration.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // Only reached through acceptLive, after the Worker has authorized the caller.
  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    // acceptWebSocket (not server.accept()) lets the runtime evict this object while sockets stay open.
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Tells every open socket something changed. Returns how many were told. */
  nudge(): number {
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(CHANGED);
        sent++;
      } catch {
        // already closing
      }
    }
    return sent;
  }

  // Clients send only "ping" (auto-answered above); anything else is a misbehaving client.
  webSocketMessage(ws: WebSocket): void {
    ws.close(1003, "unsupported");
  }

  // Finishes the close handshake; harmless where the runtime already replied to the close.
  webSocketClose(ws: WebSocket, code: number): void {
    try {
      ws.close(code === 1005 ? 1000 : code, "closing");
    } catch {
      // already closed
    }
  }
}

export const conversationRoom = (id: string) => `conv:${id}`;
export const ADMIN_ROOM = "admin";

/** Never throws: live updates are best-effort, and polling is the fallback. */
export async function nudge(env: Env, room: string): Promise<void> {
  try {
    await env.LIVE.getByName(room).nudge();
  } catch (err) {
    log("warn", "live_nudge_failed", {
      room: room === ADMIN_ROOM ? room : "conv",
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Upgrades an already-authorized caller to a socket on `room`. Browsers don't apply CORS to
 * WebSockets, so the Origin check is what stops another site opening one with the visitor's cookie.
 */
export function acceptLive(request: Request, env: Env, room: string): Promise<Response> | Response {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return apiError(426, "upgrade_required");
  }
  if (!sameOrigin(request)) return apiError(403, "forbidden");
  return env.LIVE.getByName(room).fetch(request);
}
