-- Phase 8: analytics events stored today, capped so the open /api/event beacon can't use up
-- D1's free 100K rows written a day and take the chat down with it.
ALTER TABLE usage_daily ADD COLUMN events INTEGER NOT NULL DEFAULT 0;
UPDATE meta SET value = '7' WHERE key = 'schema_version';
