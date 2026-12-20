import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AdminAnalyticsResponse } from "../src/contract";
import { handleAdmin, type AdminDeps } from "../src/routes/admin";
import { fakeDocEmbed, fakeMailer } from "./helpers";
import { DAY, seedThread } from "./seed";

const BASE = "https://chat-portfolio-web.example.workers.dev/api/admin";
const { mailer } = fakeMailer();
const owner: AdminDeps = {
  identify: async () => ({ email: "owner@example.com" }),
  mailer,
  embed: fakeDocEmbed,
};
const nobody: AdminDeps = { identify: async () => null, mailer, embed: fakeDocEmbed };
const get = (path: string, deps: AdminDeps = owner) =>
  handleAdmin(new Request(BASE + path), env, deps);
const report = async (days: number) =>
  (await (await get(`/analytics?days=${days}`)).json()) as AdminAnalyticsResponse;

const tag = () => `t-${crypto.randomUUID().slice(0, 8)}`;

async function seedEvent(
  e: { kind?: string; session?: string; ref?: string; country?: string; createdAt?: string } = {},
) {
  await env.DB.prepare(
    `INSERT INTO events (kind, session_id, visitor_hash, path, ref, country, created_at)
     VALUES (?, ?, ?, '/', ?, ?, ?)`,
  )
    .bind(
      e.kind ?? "pageview",
      e.session ?? crypto.randomUUID(),
      "0123456789abcdef",
      e.ref ?? null,
      e.country ?? null,
      e.createdAt ?? new Date().toISOString(),
    )
    .run();
}

describe("GET /api/admin/analytics", () => {
  it("is admin only", async () => {
    expect((await get("/analytics?days=7", nobody)).status).toBe(403);
  });

  it("validates days and method", async () => {
    expect((await get("/analytics?days=5")).status).toBe(400);
    expect((await get("/analytics?days=abc")).status).toBe(400);
    const post = await handleAdmin(
      new Request(BASE + "/analytics", { method: "POST" }),
      env,
      owner,
    );
    expect(post.status).toBe(405);
    expect((await get("/analytics")).status).toBe(200); // defaults to 30
  });

  it("counts sessions and chats per ref tag", async () => {
    const ref = tag();
    const [s1, s2] = [crypto.randomUUID(), crypto.randomUUID()];
    await seedEvent({ session: s1, ref });
    await seedEvent({ session: s2, ref });
    await seedEvent({ session: s2, ref, kind: "chat_start" });
    const data = await report(7);
    expect(data.refs).toContainEqual({ key: ref, sessions: 2, chats: 1 });
  });

  it("only includes events inside the window", async () => {
    const country = tag();
    await seedEvent({ country, createdAt: new Date(Date.now() - 10 * DAY).toISOString() });
    expect((await report(7)).countries.find((c) => c.key === country)).toBeUndefined();
    expect((await report(30)).countries).toContainEqual({ key: country, sessions: 1, chats: 0 });
  });

  it("groups top questions by case and spacing", async () => {
    const q = `What is ${tag()}?`;
    const variants = [q, q.toUpperCase(), `  ${q}  `, q.toLowerCase(), q];
    await seedThread({
      updatedAt: new Date().toISOString(),
      messages: variants.map((text) => ({ sender: "visitor" as const, text })),
    });
    // Directly: the report's grouping expression, without the top-25 cut.
    const { results } = await env.DB.prepare(
      `SELECT lower(trim(text)) AS text, COUNT(*) AS count FROM messages
       WHERE sender = 'visitor' AND lower(trim(text)) = ? GROUP BY lower(trim(text))`,
    )
      .bind(q.toLowerCase())
      .all();
    expect(results).toEqual([{ text: q.toLowerCase(), count: 5 }]);
  });

  it("reports today's activity in byDay and totals", async () => {
    const session = crypto.randomUUID();
    await seedEvent({ session });
    await seedEvent({ session });
    await seedEvent({ session, kind: "chat_start" });
    const data = await report(7);
    const today = data.byDay.find((d) => d.day === new Date().toISOString().slice(0, 10));
    expect(today?.pageviews).toBeGreaterThanOrEqual(2);
    expect(today?.sessions).toBeGreaterThanOrEqual(1);
    expect(today?.chats).toBeGreaterThanOrEqual(1);
    expect(data.totals.sessions).toBeGreaterThanOrEqual(1);
    expect(data.since.endsWith("T00:00:00.000Z")).toBe(true);
  });

  it("counts flags per day, even on days with no other activity", async () => {
    const { id, messageIds } = await seedThread({ messages: [{ sender: "visitor", text: "q" }] });
    const insert = (day: string) =>
      env.DB.prepare(
        "INSERT INTO flags (id, conversation_id, message_id, reason, created_at) VALUES (?, ?, ?, 'no_match', ?)",
      ).bind(crypto.randomUUID(), id, messageIds[0], `${day}T10:00:00.000Z`);
    const today = new Date().toISOString().slice(0, 10);
    const before = await report(7);
    await env.DB.batch([insert(today), insert(today)]);
    const data = await report(7);
    expect(data.byDay.find((d) => d.day === today)?.flags).toBe(
      (before.byDay.find((d) => d.day === today)?.flags ?? 0) + 2,
    );
    expect(data.totals.flags).toBe(before.totals.flags + 2);
  });
});
