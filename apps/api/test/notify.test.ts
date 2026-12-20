import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { ThreadResponse } from "../src/contract";
import worker from "../src/index";
import { signReopenToken } from "../src/lib/cookie";
import { handleNotify } from "../src/routes/notify";
import { handleReopen } from "../src/routes/reopen";
import { handleThread } from "../src/routes/thread";
import { DAY, flagsOf, knownVisitor, seedThread } from "./seed";

const ORIGIN = "https://example.com";
const post = (
  handler: (r: Request, e: Env) => Promise<Response>,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  handler(
    new Request(ORIGIN + path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
  );
const notify = (body: unknown, headers: Record<string, string> = {}) =>
  post(handleNotify, "/api/notify", body, headers);
const reopen = (body: unknown, headers: Record<string, string> = {}) =>
  post(handleReopen, "/api/reopen", body, headers);
const thread = (id: string, cookie: string) =>
  handleThread(new Request(`${ORIGIN}/api/thread?id=${id}`, { headers: { cookie } }), env);

const emailOf = (id: string) =>
  env.DB.prepare("SELECT email, created_at FROM notify_emails WHERE conversation_id = ?")
    .bind(id)
    .first<{ email: string; created_at: string }>();

const flagged = () =>
  seedThread({
    messages: [
      { sender: "visitor", text: "Salary?" },
      { sender: "assistant", text: "", outcome: "referred", reason: "sensitive_topic" },
    ],
    flags: [{ message: 1, reason: "sensitive_topic" }],
  });

describe("POST /api/notify (real local D1)", () => {
  it("saves the email for the visitor's own flagged thread, and replaces it on resubmit", async () => {
    const { id, visitor } = await flagged();
    const cookie = visitor.cookie;
    expect((await thread(id, cookie)).status).toBe(200);
    expect(((await (await thread(id, cookie)).json()) as ThreadResponse).notify).toBe(false);

    const res = await notify({ threadId: id, email: " Me@Example.com " }, { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const first = await emailOf(id);
    expect(first?.email).toBe("me@example.com");
    expect(((await (await thread(id, cookie)).json()) as ThreadResponse).notify).toBe(true);

    await new Promise((r) => setTimeout(r, 5));
    expect((await notify({ threadId: id, email: "new@example.com" }, { cookie })).status).toBe(200);
    const second = await emailOf(id);
    expect(second?.email).toBe("new@example.com");
    expect(second!.created_at > first!.created_at).toBe(true);
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM notify_emails WHERE conversation_id = ?",
    )
      .bind(id)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("404s an unflagged, foreign or cookie-less thread", async () => {
    const plain = await seedThread({ messages: [{ sender: "visitor", text: "hi" }] });
    const { id } = await flagged();
    const stranger = await knownVisitor();
    const body = (threadId: string) => ({ threadId, email: "a@b.co" });
    expect((await notify(body(plain.id), { cookie: plain.visitor.cookie })).status).toBe(404);
    expect((await notify(body(id), { cookie: stranger.cookie })).status).toBe(404);
    expect((await notify(body(id))).status).toBe(404);
    expect(await emailOf(id)).toBeNull();
  });

  it("rejects bad input and cross-site posts", async () => {
    const { id, visitor } = await flagged();
    const cookie = visitor.cookie;
    expect((await notify({ threadId: id, email: "nope" }, { cookie })).status).toBe(400);
    expect(
      (await notify({ threadId: id, email: `${"a".repeat(250)}@b.co` }, { cookie })).status,
    ).toBe(400);
    expect((await notify({ threadId: "x", email: "a@b.co" }, { cookie })).status).toBe(400);
    expect((await notify("{", { cookie })).status).toBe(400);
    expect(
      (await notify({ threadId: id, email: "a@b.co" }, { cookie, origin: "https://evil.example" }))
        .status,
    ).toBe(403);
    expect(
      (await notify({ threadId: id, email: "a@b.co", pad: "x".repeat(5000) }, { cookie })).status,
    ).toBe(413);
  });
});

describe("POST /api/reopen (real local D1)", () => {
  const nowSec = () => Math.floor(Date.now() / 1000);

  it("adopts the thread's visitor: the returned cookie reads the thread", async () => {
    const { id } = await flagged();
    const token = await signReopenToken(id, nowSec() + 3600, env.VISITOR_COOKIE_SECRET);
    const res = await reopen({ token });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ threadId: id });
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^vid=[^;]+; Path=\/api; .*HttpOnly; Secure; SameSite=Lax$/);
    const cookie = setCookie.split(";")[0];
    const read = await thread(id, cookie);
    expect(read.status).toBe(200);
    expect(((await read.json()) as ThreadResponse).threadId).toBe(id);
  });

  it("404s expired, tampered and unknown-conversation tokens; 403s without Origin", async () => {
    const { id } = await flagged();
    const secret = env.VISITOR_COOKIE_SECRET;
    const expired = await signReopenToken(id, nowSec() - 1, secret);
    const good = await signReopenToken(id, nowSec() + 3600, secret);
    // First signature character, not the last: base64's last one has unused bits and may decode the same.
    const sig = good.lastIndexOf(".") + 1;
    const tampered = good.slice(0, sig) + (good[sig] === "A" ? "B" : "A") + good.slice(sig + 1);
    const unknown = await signReopenToken(crypto.randomUUID(), nowSec() + 3600, secret);
    for (const token of [expired, tampered, unknown, 5]) {
      const res = await reopen({ token });
      expect(res.status).toBe(404);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    const noOrigin = await handleReopen(
      new Request(`${ORIGIN}/api/reopen`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: good }),
      }),
      env,
    );
    expect(noOrigin.status).toBe(403);
  });
});

describe("scheduled: notify email deletion (real local D1)", () => {
  it("deletes emails older than 30 days and still expires flags", async () => {
    const old = await flagged();
    const fresh = await flagged();
    const stale = await seedThread({
      messages: [{ sender: "visitor", text: "q" }],
      flags: [
        {
          message: 0,
          reason: "no_match",
          createdAt: new Date(Date.now() - 15 * DAY).toISOString(),
        },
      ],
    });
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO notify_emails (conversation_id, email, created_at) VALUES (?, ?, ?)",
      ).bind(old.id, "old@example.com", new Date(Date.now() - 31 * DAY).toISOString()),
      env.DB.prepare(
        "INSERT INTO notify_emails (conversation_id, email, created_at) VALUES (?, ?, ?)",
      ).bind(fresh.id, "fresh@example.com", new Date(Date.now() - 29 * DAY).toISOString()),
    ]);
    await worker.scheduled(
      createScheduledController({ cron: "0 6 * * *", scheduledTime: Date.now() }),
      env,
    );
    expect(await emailOf(old.id)).toBeNull();
    expect((await emailOf(fresh.id))?.email).toBe("fresh@example.com");
    expect((await flagsOf(stale.id))[0].status).toBe("closed");
  });
});
