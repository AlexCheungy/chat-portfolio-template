import type { HealthResponse } from "../contract";
import { apiError, json } from "../lib/http";
import { log } from "../lib/log";

export async function handleHealth(request: Request, env: Env): Promise<Response> {
  // Public and reads D1: limited per IP so a loop can't spend the daily read quota.
  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await env.IP_LIMITER.limit({ key: `health:${ip}` })).success) {
    return apiError(429, "rate_limited");
  }
  try {
    const row = await env.DB.prepare("SELECT value FROM meta WHERE key = ?")
      .bind("schema_version")
      .first<{ value: string }>();
    const body: HealthResponse = { ok: true, schemaVersion: row?.value ?? null };
    return json(body);
  } catch (err) {
    log("error", "health_db_error", { message: err instanceof Error ? err.message : String(err) });
    const body: HealthResponse = { ok: false, error: "db_unavailable" };
    return json(body, 503);
  }
}
