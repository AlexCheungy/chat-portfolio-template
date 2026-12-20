// The admin analytics report: one db.batch (one round trip) over events and visitor messages.
// Days are UTC. Chat start rate is left to the UI (chats / sessions).
import type {
  AdminAnalyticsResponse,
  AnalyticsCount,
  AnalyticsDay,
  AnalyticsQuestion,
} from "../contract";
import { ANALYTICS } from "./events";

const CHATS = `COUNT(DISTINCT CASE WHEN kind = 'chat_start' THEN session_id END)`;

// `expr` is one of the constants below, never request input. `||` with NULL is NULL, so a
// city without a country drops out.
const grouped = (expr: string) => `
SELECT ${expr} AS key, COUNT(DISTINCT session_id) AS sessions, ${CHATS} AS chats
FROM events WHERE created_at >= ?1 AND ${expr} IS NOT NULL
GROUP BY key ORDER BY sessions DESC, key LIMIT ?2`;

const emptyDay = (day: string): AnalyticsDay => ({
  day,
  visitors: 0,
  sessions: 0,
  pageviews: 0,
  chats: 0,
  questions: 0,
  flags: 0,
});

type DayRow = Omit<AnalyticsDay, "questions" | "flags">;
type Totals = { sessions: number; pageviews: number | null; chats: number };

export async function analyticsReport(
  db: D1Database,
  days: number,
  now = new Date(),
): Promise<AdminAnalyticsResponse> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - (days - 1));
  const since = start.toISOString();
  const limit = ANALYTICS.topLimit;

  const [
    byDay,
    questionsByDay,
    flagsByDay,
    totals,
    questions,
    flagTotal,
    refs,
    referrers,
    countries,
    cities,
    top,
  ] = await db.batch([
    db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(DISTINCT visitor_hash) AS visitors,
             COUNT(DISTINCT session_id) AS sessions, SUM(kind = 'pageview') AS pageviews,
             ${CHATS} AS chats
           FROM events WHERE created_at >= ?1 GROUP BY day`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS questions
           FROM messages WHERE sender = 'visitor' AND created_at >= ?1 GROUP BY day`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS flags
           FROM flags WHERE created_at >= ?1 GROUP BY day`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT COUNT(DISTINCT session_id) AS sessions, SUM(kind = 'pageview') AS pageviews,
             ${CHATS} AS chats
           FROM events WHERE created_at >= ?1`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT COUNT(*) AS questions FROM messages WHERE sender = 'visitor' AND created_at >= ?1`,
      )
      .bind(since),
    db.prepare(`SELECT COUNT(*) AS flags FROM flags WHERE created_at >= ?1`).bind(since),
    db.prepare(grouped("ref")).bind(since, limit),
    db.prepare(grouped("referrer_host")).bind(since, limit),
    db.prepare(grouped("country")).bind(since, limit),
    db.prepare(grouped("city || ', ' || country")).bind(since, limit),
    db
      .prepare(
        `SELECT lower(trim(text)) AS text, COUNT(*) AS count
           FROM messages WHERE sender = 'visitor' AND created_at >= ?1
           GROUP BY lower(trim(text)) ORDER BY count DESC, text LIMIT ?2`,
      )
      .bind(since, limit),
  ]);

  const merged = new Map<string, AnalyticsDay>();
  for (const row of byDay.results as DayRow[]) {
    merged.set(row.day, { ...row, pageviews: row.pageviews ?? 0, questions: 0, flags: 0 });
  }
  for (const row of questionsByDay.results as { day: string; questions: number }[]) {
    merged.set(row.day, {
      ...(merged.get(row.day) ?? emptyDay(row.day)),
      questions: row.questions,
    });
  }
  for (const row of flagsByDay.results as { day: string; flags: number }[]) {
    merged.set(row.day, { ...(merged.get(row.day) ?? emptyDay(row.day)), flags: row.flags });
  }

  const total = (totals.results[0] ?? {}) as Partial<Totals>;
  return {
    days,
    since,
    totals: {
      sessions: total.sessions ?? 0,
      pageviews: total.pageviews ?? 0,
      chats: total.chats ?? 0,
      questions: (questions.results[0] as { questions?: number } | undefined)?.questions ?? 0,
      flags: (flagTotal.results[0] as { flags?: number } | undefined)?.flags ?? 0,
    },
    byDay: [...merged.values()].sort((a, b) => b.day.localeCompare(a.day)),
    refs: refs.results as AnalyticsCount[],
    referrers: referrers.results as AnalyticsCount[],
    countries: countries.results as AnalyticsCount[],
    cities: cities.results as AnalyticsCount[],
    topQuestions: top.results as AnalyticsQuestion[],
  };
}
