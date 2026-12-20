// POST /api/reopen {token}: the link in a reply email. A valid token adopts the conversation's
// visitor identity (sets the normal vid cookie), so /api/thread, polling and follow-ups just work
// on any device. Invalid, tampered and expired tokens all look the same: 404.
import { CHAT } from "../chat/config";
import type { ReopenResponse } from "../contract";
import { signVisitorId, verifyReopenToken, visitorCookie } from "../lib/cookie";
import { apiError, json, readJsonObject, sameOriginJson } from "../lib/http";
import { log } from "../lib/log";
import { NOTIFY } from "../notify/config";
import { conversationVisitor } from "../notify/store";

export async function handleReopen(request: Request, env: Env): Promise<Response> {
  if (!sameOriginJson(request)) return apiError(403, "forbidden");
  const body = await readJsonObject(request, NOTIFY.maxBodyBytes);
  if (body instanceof Response) return body;

  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await env.IP_LIMITER.limit({ key: ip })).success) {
    return apiError(429, "rate_limited");
  }

  const secret = env.VISITOR_COOKIE_SECRET;
  const id = await verifyReopenToken(body.token, secret, Math.floor(Date.now() / 1000));
  const visitorId = id ? await conversationVisitor(env.DB, id) : null;
  if (!id || !visitorId) return apiError(404, "not_found");

  log("info", "thread_reopened", { conversationId: id });
  return json({ threadId: id } satisfies ReopenResponse, 200, {
    "set-cookie": visitorCookie(await signVisitorId(visitorId, secret), CHAT.cookieMaxAgeSec),
  });
}
