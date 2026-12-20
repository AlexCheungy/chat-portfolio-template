-- Phase 4: chat. Timestamps are ISO 8601 UTC strings from Date.toISOString(), so they compare as text.
CREATE TABLE visitors (
  id          TEXT PRIMARY KEY,          -- random UUID, held by the browser in a signed cookie
  created_at  TEXT NOT NULL,
  verified_at TEXT                        -- last Turnstile pass
);

CREATE TABLE conversations (
  id         TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL REFERENCES visitors(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX conversations_by_visitor ON conversations (visitor_id);

CREATE TABLE messages (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  sender          TEXT NOT NULL CHECK (sender IN ('visitor', 'assistant', 'owner')),  -- set by the server only
  text            TEXT NOT NULL,
  outcome         TEXT CHECK (outcome IN ('answered', 'referred', 'off_topic', 'stopped', 'error')),
  reason          TEXT,      -- FlagReason when referred
  sources         TEXT,      -- JSON array of cited chunk ids
  top_score       REAL,      -- best retrieval score, kept for re-tuning minScore
  tokens          INTEGER,   -- Groq total tokens for this turn
  ttft_ms         INTEGER,   -- time to first answer token
  created_at      TEXT NOT NULL
);
CREATE INDEX messages_by_conversation ON messages (conversation_id, created_at);

CREATE TABLE flags (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  message_id      TEXT NOT NULL REFERENCES messages(id),
  reason          TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'closed')),
  created_at      TEXT NOT NULL
);
CREATE INDEX flags_by_status ON flags (status, created_at);

CREATE TABLE usage_daily (
  day      TEXT PRIMARY KEY,   -- YYYY-MM-DD, UTC
  requests INTEGER NOT NULL DEFAULT 0,
  tokens   INTEGER NOT NULL DEFAULT 0
);

UPDATE meta SET value = '2' WHERE key = 'schema_version';
