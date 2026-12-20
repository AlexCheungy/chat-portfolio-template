import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { dailySalt } from "../src/analytics/events";
import worker from "../src/index";
import { DAY } from "./seed";

const saltDays = async () =>
  (
    await env.DB.prepare("SELECT day FROM analytics_salt ORDER BY day").all<{ day: string }>()
  ).results.map((r) => r.day);

const insertEvent = (sessionId: string, hash: string, createdAt: string) =>
  env.DB.prepare(
    "INSERT INTO events (kind, session_id, visitor_hash, path, created_at) VALUES ('pageview', ?, ?, '/', ?)",
  ).bind(sessionId, hash, createdAt);

describe("dailySalt (real local D1)", () => {
  // Far-off days, so the per-isolate cache never already holds them.
  it("uses the stored salt when another isolate created it first", async () => {
    await env.DB.prepare("INSERT INTO analytics_salt (day, salt) VALUES (?, ?)")
      .bind("2031-01-01", "seeded")
      .run();
    expect(await dailySalt(env.DB, "2031-01-01")).toBe("seeded");
  });

  it("deletes earlier days' salts when a new day's salt is created", async () => {
    await env.DB.prepare("INSERT INTO analytics_salt (day, salt) VALUES (?, ?)")
      .bind("2031-02-01", "old")
      .run();
    const salt = await dailySalt(env.DB, "2031-02-02");
    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    expect(await saltDays()).toEqual(["2031-02-02"]);
  });
});

describe("migration 0006 re-key (real local D1)", () => {
  it("keeps visitors per day and leaves no old-style hash", async () => {
    const reKey = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0006"))?.queries.find((q) =>
      q.includes("UPDATE events"),
    );
    expect(reKey).toBeDefined();
    const id = crypto.randomUUID();
    const [a, b, c] = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc"];
    await env.DB.batch([
      insertEvent(id, a, "2020-03-01T10:00:00.000Z"),
      insertEvent(id, b, "2020-03-01T11:00:00.000Z"),
      insertEvent(id, a, "2020-03-02T10:00:00.000Z"),
      insertEvent(id, c, "2020-03-02T11:00:00.000Z"),
      insertEvent(id, c, "2020-03-02T12:00:00.000Z"),
    ]);
    const perDay = async () =>
      (
        await env.DB.prepare(
          `SELECT substr(created_at, 1, 10) AS day, COUNT(DISTINCT visitor_hash) AS n
           FROM events WHERE session_id = ? GROUP BY day ORDER BY day`,
        )
          .bind(id)
          .all()
      ).results;
    const before = await perDay();
    await env.DB.prepare(reKey!).run();
    expect(await perDay()).toEqual(before);
    const hashes = await env.DB.prepare("SELECT visitor_hash FROM events WHERE session_id = ?")
      .bind(id)
      .all<{ visitor_hash: string }>();
    for (const { visitor_hash } of hashes.results) expect(visitor_hash).toMatch(/^r\d+$/);
  });
});

describe("scheduled: analytics retention (real local D1)", () => {
  it("deletes events older than 13 months and past days' salts", async () => {
    const id = crypto.randomUUID();
    const yesterday = new Date(Date.now() - DAY).toISOString().slice(0, 10);
    await env.DB.batch([
      insertEvent(id, "old", new Date(Date.now() - 400 * DAY).toISOString()),
      insertEvent(id, "kept", new Date(Date.now() - 300 * DAY).toISOString()),
      env.DB.prepare("INSERT INTO analytics_salt (day, salt) VALUES (?, 'x')").bind(yesterday),
    ]);
    await worker.scheduled(
      createScheduledController({ cron: "0 6 * * *", scheduledTime: Date.now() }),
      env,
    );
    const left = await env.DB.prepare("SELECT visitor_hash FROM events WHERE session_id = ?")
      .bind(id)
      .all<{ visitor_hash: string }>();
    expect(left.results.map((r) => r.visitor_hash)).toEqual(["kept"]);
    expect(await saltDays()).not.toContain(yesterday);
  });
});
