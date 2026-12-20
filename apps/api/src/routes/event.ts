// POST /api/event: the page-view and chat-start beacon. Analytics never surfaces an error to a
// visitor, so a failed insert is logged and still answered with 204.
import {
  ANALYTICS,
  dailySalt,
  insertEvent,
  parseEvent,
  referrerHost,
  takeEventSlot,
  visitorHash,
} from "../analytics/events";
import { apiError } from "../lib/http";
import { log } from "../lib/log";

export async function handleEvent(request: Request, env: Env): Promise<Response> {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return apiError(400, "bad_request");
  }
  if (Number(request.headers.get("content-length") ?? 0) > ANALYTICS.maxBodyBytes) {
    return apiError(413, "too_long");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > ANALYTICS.maxBodyBytes) {
    return apiError(413, "too_long");
  }

  // Own key prefix: page views don't use up the visitor's chat allowance on the same binding.
  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await env.IP_LIMITER.limit({ key: `event:${ip}` })).success) {
    return apiError(429, "rate_limited");
  }

  const event = parseEvent(text);
  if (!event) return apiError(400, "bad_request");

  const now = new Date().toISOString();
  const cf = request.cf as { country?: string; city?: string } | undefined;
  const day = now.slice(0, 10);
  try {
    // Inside the try: a cap or salt failure is logged like an insert failure, still 204.
    if (!(await takeEventSlot(env.DB, day, ANALYTICS.maxEventsPerDay))) {
      log("warn", "event_cap_reached");
      return noContent();
    }
    const salt = await dailySalt(env.DB, day);
    await insertEvent(env.DB, {
      kind: event.kind,
      sessionId: event.sessionId,
      visitorHash: await visitorHash(
        salt,
        day,
        ip ?? "unknown",
        request.headers.get("user-agent") ?? "",
      ),
      path: event.path,
      ref: event.ref,
      referrerHost: referrerHost(event.referrer, new URL(request.url).hostname),
      country: cf?.country ?? null,
      city: cf?.city?.slice(0, ANALYTICS.maxCityChars) ?? null,
      createdAt: now,
    });
  } catch (err) {
    log("warn", "event_insert_failed", { message: err instanceof Error ? err.message : "unknown" });
  }
  return noContent();
}

const noContent = () =>
  new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
