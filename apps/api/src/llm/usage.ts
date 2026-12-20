// Per-provider daily usage in D1: lets the chain skip a provider that is spent or cooling down.
// Counts are advisory (the provider's own 429 is the real limit), so races and drift are harmless.
import { CHAT, type ProviderSpec } from "../chat/config";
import { log } from "../lib/log";

export type UsageRow = {
  provider: string;
  requests: number;
  tokens: number;
  cooldown_until: string | null;
};

export async function loadUsageToday(db: D1Database, day: string): Promise<Map<string, UsageRow>> {
  const { results } = await db
    .prepare(
      "SELECT provider, requests, tokens, cooldown_until FROM provider_usage_daily WHERE day = ?",
    )
    .bind(day)
    .all<UsageRow>();
  return new Map(results.map((row) => [row.provider, row]));
}

/** The chain's "open circuit" check: out of requests or tokens, or still cooling down after a 429. */
export function isSpent(spec: ProviderSpec, row: UsageRow | undefined, nowIso: string): boolean {
  if (!row) return false;
  if (row.cooldown_until !== null && row.cooldown_until > nowIso) return true;
  if (spec.dailyRequests !== null && row.requests >= spec.dailyRequests) return true;
  if (spec.dailyTokens !== null && row.tokens >= spec.dailyTokens) return true;
  return false;
}

/** Pauses a provider until `untilIso`. Never throws: a missed cooldown only costs one more 429. */
export async function coolDown(
  db: D1Database,
  provider: string,
  day: string,
  untilIso: string,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO provider_usage_daily (day, provider, cooldown_until) VALUES (?1, ?2, ?3)
         ON CONFLICT(day, provider) DO UPDATE SET cooldown_until = excluded.cooldown_until`,
      )
      .bind(day, provider, untilIso)
      .run();
  } catch (err) {
    log("error", "provider_cooldown_failed", {
      provider,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/** One answered request; goes into the same batch as the message row (store.ts finishTurn). */
export function usageUpsert(
  db: D1Database,
  provider: string,
  day: string,
  tokens: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO provider_usage_daily (day, provider, requests, tokens) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT(day, provider) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens`,
    )
    .bind(day, provider, tokens);
}

/**
 * "GPT-OSS 120B via Groq". Labels are computed on read, so renaming one needs no data fix.
 * A model that changed since the row was saved (or a link since removed) gets a raw label.
 */
export function answeredByLabel(provider: string | null, model: string | null): string | null {
  if (provider === null) return null;
  const spec = CHAT.providers.find((p) => p.id === provider);
  if (spec && spec.model === model) return `${spec.modelLabel} via ${spec.providerLabel}`;
  return `${model ?? "unknown model"} via ${spec?.providerLabel ?? provider}`;
}
