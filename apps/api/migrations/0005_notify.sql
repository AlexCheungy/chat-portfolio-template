-- Phase 7: reply notifications. Emails are optional, one per conversation, deleted after 30 days by the cron.
CREATE TABLE notify_emails (
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id),
  email           TEXT NOT NULL,
  created_at      TEXT NOT NULL   -- reset when the visitor submits again; the 30 days count from here
);
CREATE INDEX notify_emails_by_created ON notify_emails (created_at);
-- Emails sent today, all kinds, capped below Resend's free 100/day.
ALTER TABLE usage_daily ADD COLUMN emails INTEGER NOT NULL DEFAULT 0;
UPDATE meta SET value = '5' WHERE key = 'schema_version';
