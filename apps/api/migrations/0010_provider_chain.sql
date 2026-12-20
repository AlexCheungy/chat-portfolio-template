-- Phase 12: which provider and model wrote each assistant message, and per-provider daily usage
-- so the chain skips a provider that is out of quota or cooling down after a 429.
ALTER TABLE messages ADD COLUMN provider TEXT; -- CHAT.providers id, e.g. 'groq'; null for canned replies
ALTER TABLE messages ADD COLUMN model TEXT;    -- the provider's model id
CREATE TABLE provider_usage_daily (
  day            TEXT NOT NULL,                  -- YYYY-MM-DD, UTC
  provider       TEXT NOT NULL,
  requests       INTEGER NOT NULL DEFAULT 0,
  tokens         INTEGER NOT NULL DEFAULT 0,
  cooldown_until TEXT,                           -- ISO time; skip the provider until then
  PRIMARY KEY (day, provider)
);
UPDATE meta SET value = '10' WHERE key = 'schema_version';
