-- Phase 8: the daily visitor hash is keyed by a random salt that is deleted once its day is over,
-- so old hashes can't be recomputed even by someone holding every secret (Phase 6 used the cookie
-- secret; 0004's column comment predates this).
CREATE TABLE analytics_salt (
  day  TEXT PRIMARY KEY,   -- YYYY-MM-DD, UTC
  salt TEXT NOT NULL       -- 32 random bytes, hex
);
-- Old hashes were keyed by the long-lived cookie secret. Replace each with its rank among that day's
-- distinct hashes: visitors-per-day stays the same, the link to an IP is gone. New hashes are
-- 16 hex characters and re-keyed ones are 'r<n>', so the two never collide.
UPDATE events SET visitor_hash = 'r' || (
  SELECT rk FROM (
    SELECT id, dense_rank() OVER (PARTITION BY substr(created_at, 1, 10) ORDER BY visitor_hash) AS rk
    FROM events
  ) AS ranked WHERE ranked.id = events.id
);
UPDATE meta SET value = '6' WHERE key = 'schema_version';
