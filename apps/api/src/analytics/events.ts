// Analytics ingest: validate a browser event, reduce it to what we keep, and store it.
// Privacy: no raw IP or user agent is stored. They only feed a daily rotating hash (visitorHash).
import type { EventKind, EventRequest } from "../contract";
import { hmacKey } from "../lib/cookie";
import { isUuid } from "../lib/http";

export const ANALYTICS = {
  maxBodyBytes: 2048,
  maxPathChars: 200,
  refPattern: /^[A-Za-z0-9_.-]{1,40}$/,
  maxReferrerChars: 500,
  maxCityChars: 80,
  defaultDays: 30,
  allowedDays: [7, 30, 90],
  topLimit: 25,
  retentionDays: 395, // 13 months: enough for a year-over-year comparison
  // Each stored event costs ~3 D1 rows written (row, index, counter): 10K caps the beacon at ~30K
  // of the free 100K/day, whatever the number of IPs. Real traffic is far below it.
  maxEventsPerDay: 10_000,
} as const;

const KINDS: readonly EventKind[] = ["pageview", "chat_start"];

/** The event, cleaned, or null if it's not a valid one. */
export function parseEvent(text: string): EventRequest | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { kind, sessionId, path, ref, referrer } = body as Record<string, unknown>;
  if (!KINDS.includes(kind as EventKind) || !isUuid(sessionId)) return null;
  if (typeof path !== "string" || !path.startsWith("/") || path.length > ANALYTICS.maxPathChars) {
    return null;
  }
  if (ref != null && typeof ref !== "string") return null;
  if (referrer != null && typeof referrer !== "string") return null;
  return {
    kind: kind as EventKind,
    sessionId,
    path: path.split(/[?#]/)[0], // queries can carry personal data
    // A typo'd ref still counts as a visit, just untagged.
    ref: ref && ANALYTICS.refPattern.test(ref) ? ref : null,
    referrer: referrer && referrer.length <= ANALYTICS.maxReferrerChars ? referrer : null,
  };
}

/** Hostname of an http(s) referrer, or null for anything else and for our own host. */
export function referrerHost(referrer: string | null, requestHost: string): string | null {
  if (!referrer) return null;
  try {
    const url = new URL(referrer);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname === requestHost ? null : url.hostname;
  } catch {
    return null;
  }
}

// One salt per UTC day, cached per isolate. Only the day's salt is ever kept in memory.
let saltCache: { day: string; salt: string } | null = null;

/**
 * The visitor-hash salt for `day`, creating it on the day's first event and deleting earlier
 * days' salts in the same batch. Uses the stored salt, never the generated one, so two isolates
 * racing on a day's first event agree on the winner's salt.
 */
export async function dailySalt(db: D1Database, day: string): Promise<string> {
  if (saltCache?.day === day) return saltCache.salt;
  const fresh = [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const [, , selected] = await db.batch<{ salt: string }>([
    db
      .prepare("INSERT INTO analytics_salt (day, salt) VALUES (?1, ?2) ON CONFLICT(day) DO NOTHING")
      .bind(day, fresh),
    db.prepare("DELETE FROM analytics_salt WHERE day < ?1").bind(day),
    db.prepare("SELECT salt FROM analytics_salt WHERE day = ?1").bind(day),
  ]);
  const salt = selected.results[0].salt;
  saltCache = { day, salt };
  return salt;
}

/**
 * Same person, same day → same 16-hex hash; tomorrow it's different, so days can't be linked and
 * the IP can't be read back. The salt is deleted once its day ends, so old days can't be
 * recomputed by anyone. shortcut: someone with D1 read access today could brute-force today's
 * rows from the stored salt; accepted (the privacy page says so).
 */
export async function visitorHash(
  salt: string,
  day: string,
  ip: string,
  userAgent: string,
): Promise<string> {
  const data = new TextEncoder().encode(`analytics|${day}|${ip}|${userAgent}`);
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(salt), data);
  return [...new Uint8Array(signature, 0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Deletes events older than `cutoff` and salts of days before `today`; returns events deleted. */
export async function deleteOldEvents(
  db: D1Database,
  cutoff: string,
  today: string,
): Promise<number> {
  const [events] = await db.batch([
    db.prepare("DELETE FROM events WHERE created_at < ?").bind(cutoff),
    db.prepare("DELETE FROM analytics_salt WHERE day < ?").bind(today),
  ]);
  return events.meta.changes;
}

export type EventRow = {
  kind: EventKind;
  sessionId: string;
  visitorHash: string;
  path: string;
  ref: string | null;
  referrerHost: string | null;
  country: string | null;
  city: string | null;
  createdAt: string;
};

/** Atomically counts one event for `day`; false once `cap` is reached (the WHERE skips the update). */
export async function takeEventSlot(db: D1Database, day: string, cap: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO usage_daily (day, events) VALUES (?1, 1)
       ON CONFLICT(day) DO UPDATE SET events = events + 1 WHERE events < ?2
       RETURNING events`,
    )
    .bind(day, cap)
    .first();
  return row !== null;
}

export async function insertEvent(db: D1Database, row: EventRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO events (kind, session_id, visitor_hash, path, ref, referrer_host, country, city, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(
      row.kind,
      row.sessionId,
      row.visitorHash,
      row.path,
      row.ref,
      row.referrerHost,
      row.country,
      row.city,
      row.createdAt,
    )
    .run();
}
