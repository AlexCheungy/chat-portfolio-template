import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { ANALYTICS, visitorHash } from "../src/analytics/events";
import { handleEvent } from "../src/routes/event";

const URL_ = "https://chat-portfolio-web.example.workers.dev/api/event";
const IP = "203.0.113.9";

type Body = {
  kind?: unknown;
  sessionId?: unknown;
  path?: unknown;
  ref?: unknown;
  referrer?: unknown;
};
const body = (over: Body = {}) => ({
  kind: "pageview",
  sessionId: crypto.randomUUID(),
  path: "/",
  ref: null,
  referrer: null,
  ...over,
});

const eventRequest = (payload: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "test-ua", ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    cf: { country: "DE", city: "Berlin" } as never,
  });

type Row = Record<string, string | number | null>;
const rowFor = async (sessionId: unknown) =>
  env.DB.prepare("SELECT * FROM events WHERE session_id = ?").bind(sessionId).first<Row>();

describe("POST /api/event", () => {
  it("stores a page view with location and a 16-hex visitor hash", async () => {
    const b = body({ ref: "acme" });
    const res = await handleEvent(eventRequest(b), env);
    expect(res.status).toBe(204);
    const row = await rowFor(b.sessionId);
    expect(row).toMatchObject({
      kind: "pageview",
      path: "/",
      ref: "acme",
      country: "DE",
      city: "Berlin",
    });
    expect(row?.visitor_hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("stores no raw IP anywhere", async () => {
    const b = body({ kind: "chat_start" });
    expect((await handleEvent(eventRequest(b, { "cf-connecting-ip": IP }), env)).status).toBe(204);
    const row = await rowFor(b.sessionId);
    expect(row).not.toBeNull();
    for (const value of Object.values(row ?? {})) expect(String(value)).not.toContain(IP);
  });

  it("gives the same hash within a day and a different one the next day", async () => {
    const a = await visitorHash("s", "2026-12-09", IP, "ua");
    expect(await visitorHash("s", "2026-12-09", IP, "ua")).toBe(a);
    expect(await visitorHash("s", "2026-12-10", IP, "ua")).not.toBe(a);
  });

  it("keys the hash with today's salt: same visitor, same hash, one salt row", async () => {
    const day = new Date().toISOString().slice(0, 10);
    const a = body();
    const b = body();
    await handleEvent(eventRequest(a, { "cf-connecting-ip": IP }), env);
    await handleEvent(eventRequest(b, { "cf-connecting-ip": IP }), env);
    const hashA = (await rowFor(a.sessionId))?.visitor_hash;
    expect((await rowFor(b.sessionId))?.visitor_hash).toBe(hashA);
    const salts = await env.DB.prepare("SELECT salt FROM analytics_salt WHERE day = ?")
      .bind(day)
      .all<{ salt: string }>();
    expect(salts.results).toHaveLength(1);
    expect(hashA).toBe(await visitorHash(salts.results[0].salt, day, IP, "test-ua"));
    // Phase 6 keyed the hash with the cookie secret; it must no longer predict it.
    expect(hashA).not.toBe(await visitorHash(env.VISITOR_COOKIE_SECRET, day, IP, "test-ua"));
  });

  it("still answers 204 when the salt lookup fails", async () => {
    const broken = new Proxy(env, {
      get: (target, key) =>
        key === "DB"
          ? {
              prepare: () => {
                throw new Error("d1 down");
              },
              batch: async () => {
                throw new Error("d1 down");
              },
            }
          : Reflect.get(target, key),
    });
    const b = body();
    expect((await handleEvent(eventRequest(b), broken)).status).toBe(204);
    expect(await rowFor(b.sessionId)).toBeNull();
  });

  it("keeps the referrer's hostname only, and drops self-referrals and odd schemes", async () => {
    const cases: [string, string | null][] = [
      ["https://www.linkedin.com/in/x?y=1", "www.linkedin.com"],
      ["https://chat-portfolio-web.example.workers.dev/admin/", null],
      ["javascript:alert(1)", null],
    ];
    for (const [referrer, expected] of cases) {
      const b = body({ referrer });
      await handleEvent(eventRequest(b), env);
      expect((await rowFor(b.sessionId))?.referrer_host).toBe(expected);
    }
  });

  it("strips the query from the path and nulls an invalid ref", async () => {
    const b = body({ path: "/?ref=a&email=x", ref: "<script>" });
    expect((await handleEvent(eventRequest(b), env)).status).toBe(204);
    expect(await rowFor(b.sessionId)).toMatchObject({ path: "/", ref: null });
  });

  it("rejects bad input", async () => {
    const cases: [Request, number][] = [
      [eventRequest("{nope"), 400],
      [eventRequest(body({ kind: "click" })), 400],
      [eventRequest(body({ sessionId: "not-a-uuid" })), 400],
      [eventRequest(body({ path: "admin" })), 400],
      [eventRequest(null), 400],
      [
        new Request(URL_, {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: JSON.stringify(body()),
        }),
        400,
      ],
      [eventRequest(body({ referrer: "x".repeat(3000) })), 413],
    ];
    for (const [req, status] of cases) expect((await handleEvent(req, env)).status).toBe(status);
  });

  it("stops storing events at the daily cap, still answering 204", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      `INSERT INTO usage_daily (day, events) VALUES (?1, ?2)
       ON CONFLICT(day) DO UPDATE SET events = ?2`,
    )
      .bind(day, ANALYTICS.maxEventsPerDay)
      .run();
    const b = body();
    expect((await handleEvent(eventRequest(b), env)).status).toBe(204);
    expect(await rowFor(b.sessionId)).toBeNull();
    await env.DB.prepare("UPDATE usage_daily SET events = 0 WHERE day = ?").bind(day).run();
    const c = body();
    await handleEvent(eventRequest(c), env);
    expect(await rowFor(c.sessionId)).not.toBeNull();
  });

  it("enforces the per-IP limiter under its own key", async () => {
    const limiter = { limit: vi.fn(async () => ({ success: false })) };
    const testEnv = new Proxy(env, {
      get: (target, key) => (key === "IP_LIMITER" ? limiter : Reflect.get(target, key)),
    });
    const res = await handleEvent(eventRequest(body(), { "cf-connecting-ip": IP }), testEnv);
    expect(res.status).toBe(429);
    expect(limiter.limit).toHaveBeenCalledWith({ key: `event:${IP}` });
  });

  it("returns 405 with Allow: POST for a GET", async () => {
    const res = await exports.default.fetch(URL_);
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });
});
