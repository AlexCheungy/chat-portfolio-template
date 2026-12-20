// POST /api/notify: the visitor leaves an email to hear about the owner's reply. Only for the
// caller's own thread, and only once it has been flagged (the field only shows on a referral).
import { getOwnedConversation } from "../chat/store";
import type { OkResponse } from "../contract";
import { readCookie, verifyVisitorCookie } from "../lib/cookie";
import { apiError, isUuid, json, readJsonObject, sameOriginJson } from "../lib/http";
import { log } from "../lib/log";
import { isEmail, NOTIFY } from "../notify/config";
import { hasFlag, saveNotifyEmail } from "../notify/store";

export async function handleNotify(request: Request, env: Env): Promise<Response> {
  if (!sameOriginJson(request)) return apiError(403, "forbidden");
  const body = await readJsonObject(request, NOTIFY.maxBodyBytes);
  if (body instanceof Response) return body;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : null;
  if (!isUuid(body.threadId) || !isEmail(email)) return apiError(400, "bad_request");

  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await env.IP_LIMITER.limit({ key: ip })).success) {
    return apiError(429, "rate_limited");
  }

  const visitorId = await verifyVisitorCookie(
    readCookie(request, "vid"),
    env.VISITOR_COOKIE_SECRET,
  );
  const owned = visitorId ? await getOwnedConversation(env.DB, body.threadId, visitorId) : null;
  if (!owned || !(await hasFlag(env.DB, body.threadId))) return apiError(404, "not_found");

  await saveNotifyEmail(env.DB, body.threadId, email, new Date().toISOString());
  log("info", "notify_saved", { conversationId: body.threadId });
  return json({ ok: true } satisfies OkResponse);
}
