// Counts LLM provider failures per day and emails the owner once when they keep happening.
import { CHAT } from "../chat/config";
import { log } from "../lib/log";
import type { Mailer } from "../notify/mailer";
import { providerAlert } from "../notify/messages";
import type { LlmError } from "./groq";

/** Counts the failure; on the day's Nth (exactly N, so once a day) emails the owner. Never throws. */
export async function reportLlmFailure(
  env: Env,
  mailer: Mailer,
  provider: string,
  err: LlmError,
): Promise<void> {
  try {
    const day = new Date().toISOString().slice(0, 10);
    // Atomic like takeEmailSlot: two failures at once can't both see the same count.
    const row = await env.DB.prepare(
      `INSERT INTO usage_daily (day, llm_failures) VALUES (?1, 1)
       ON CONFLICT(day) DO UPDATE SET llm_failures = llm_failures + 1
       RETURNING llm_failures`,
    )
      .bind(day)
      .first<{ llm_failures: number }>();
    const count = row?.llm_failures ?? 0;
    if (count === CHAT.fallback.alertAfterFailures) {
      await mailer.send(
        providerAlert(env, provider, err.kind, err.message, count),
        "provider_alert",
      );
    }
  } catch (e) {
    log("error", "provider_alert_failed", { message: e instanceof Error ? e.message : String(e) });
  }
}
