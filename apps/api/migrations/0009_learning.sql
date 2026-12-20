-- Phase 9: learning loop. Answer bank, corrections, overnight audit verdicts, owner-picked chips.
CREATE TABLE answer_bank (
  id              TEXT PRIMARY KEY,
  question        TEXT NOT NULL,
  answer          TEXT NOT NULL,
  conversation_id TEXT REFERENCES conversations(id),  -- where it came from; null if typed fresh
  message_id      TEXT REFERENCES messages(id),       -- the owner message it was saved from
  model           TEXT NOT NULL,   -- embedding model; rows on another model are skipped
  vector          TEXT NOT NULL,   -- base64 little-endian float32, unit length (as in the bundled index)
  created_at      TEXT NOT NULL,
  retired_at      TEXT             -- set by Retire; retired rows are never retrieved
);
CREATE INDEX answer_bank_live ON answer_bank (retired_at, created_at);

CREATE TABLE chips (
  position   INTEGER PRIMARY KEY,  -- 0-based display order; the list is replaced as a whole
  question   TEXT NOT NULL,
  topic      TEXT
);

ALTER TABLE messages ADD COLUMN corrected_at TEXT;   -- the owner marked this assistant answer wrong
ALTER TABLE messages ADD COLUMN audit TEXT;          -- 'ok' | 'suspect' | 'unclear', checked in code
ALTER TABLE messages ADD COLUMN audit_note TEXT;     -- the auditor's one-line reason, for the owner
ALTER TABLE messages ADD COLUMN audited_at TEXT;
CREATE INDEX messages_unaudited ON messages (outcome, audited_at, created_at);
UPDATE meta SET value = '9' WHERE key = 'schema_version';
