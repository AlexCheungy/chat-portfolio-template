-- Phase 6: analytics. One row per page view or chat start. No raw IP: visitor_hash is a daily
-- rotating HMAC (src/analytics/events.ts), so it can't be read back or linked across days.
CREATE TABLE events (
  id            INTEGER PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('pageview', 'chat_start')),
  session_id    TEXT NOT NULL,      -- random per browser tab (sessionStorage)
  visitor_hash  TEXT NOT NULL,      -- 16 hex chars, changes every UTC day
  path          TEXT NOT NULL,      -- query and hash stripped
  ref           TEXT,               -- ?ref= tag
  referrer_host TEXT,               -- hostname only; self-referrals dropped
  country       TEXT,               -- request.cf.country
  city          TEXT,               -- request.cf.city
  created_at    TEXT NOT NULL       -- ISO 8601 UTC
);
CREATE INDEX events_by_time ON events (created_at);
UPDATE meta SET value = '4' WHERE key = 'schema_version';
