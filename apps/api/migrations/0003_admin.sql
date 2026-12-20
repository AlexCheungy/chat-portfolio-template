-- Phase 5: admin inbox and human mode.
-- 1 once the owner has replied: the assistant stays quiet until the owner hands the thread back.
ALTER TABLE conversations ADD COLUMN human_mode INTEGER NOT NULL DEFAULT 0;
ALTER TABLE flags ADD COLUMN resolved_at TEXT;
ALTER TABLE flags ADD COLUMN resolution TEXT;   -- 'replied' | 'dismissed' | 'expired', checked in code
CREATE INDEX flags_by_conversation ON flags (conversation_id, status);
CREATE INDEX conversations_by_updated ON conversations (updated_at);
UPDATE meta SET value = '3' WHERE key = 'schema_version';
