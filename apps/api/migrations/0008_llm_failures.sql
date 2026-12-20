-- Phase 10: LLM provider failures today (Groq or the Workers AI fallback). The day's
-- CHAT.fallback.alertAfterFailures-th failure emails the owner, once.
ALTER TABLE usage_daily ADD COLUMN llm_failures INTEGER NOT NULL DEFAULT 0;
UPDATE meta SET value = '8' WHERE key = 'schema_version';
