import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { AdminInboxResponse, AdminThreadResponse } from "../src/contract";
import { handleAdmin, type AdminDeps } from "../src/routes/admin";
import { verifyReopenToken } from "../src/lib/cookie";
import { saveNotifyEmail } from "../src/notify/store";
import { fakeDocEmbed, fakeMailer } from "./helpers";
import { flagsOf, hoursAgo, seedThread } from "./seed";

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
const post = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  deps: AdminDeps = owner,
) =>
  handleAdmin(
    new Request(BASE + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://chat-portfolio-web.example.workers.dev",
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env,
    deps,
  );

const countRows = async () =>
  env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM messages) AS m, (SELECT COUNT(*) FROM flags WHERE status = 'open') AS f, (SELECT COUNT(*) FROM conversations WHERE human_mode = 1) AS h",
  ).first();

const referred = () =>
  seedThread({
    messages: [
      { sender: "visitor", text: "What salary is Pat expecting?" },
      { sender: "assistant", text: "", outcome: "referred", reason: "sensitive_topic" },
    ],
    flags: [{ message: 1, reason: "sensitive_topic" }],
  });

describe("/api/admin (real local D1)", () => {
  it("rejects every route and method without an identity, and writes nothing", async () => {
    const { id } = await referred();
    const before = await countRows();
    const responses = await Promise.all([
      get("/me", nobody),
      get("/conversations", nobody),
      get(`/conversations/${id}`, nobody),
      get("/nope", nobody),
      get("", nobody),
      post(`/conversations/${id}/reply`, { text: "hi" }, {}, nobody),
      post(`/conversations/${id}/dismiss`, {}, {}, nobody),
      post(`/conversations/${id}/handback`, {}, {}, nobody),
      post("/conversations/not-a-uuid/reply", "[", {}, nobody),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "forbidden" });
    }
    expect(await countRows()).toEqual(before);
  });

  it("rejects a request with no Access header using the real verifier", async () => {
    expect((await handleAdmin(new Request(`${BASE}/me`), env)).status).toBe(403);
    const forged = new Request(`${BASE}/me`, { headers: { "cf-access-jwt-assertion": "a.b.c" } });
    expect((await handleAdmin(forged, env)).status).toBe(403);
    expect((await exports.default.fetch(`${BASE}/conversations`)).status).toBe(403);
  });

  it("returns the admin's email from /me", async () => {
    const res = await get("/me");
    expect(await res.json()).toEqual({ email: "owner@example.com" });
  });

  it("lists flagged conversations first, oldest flag first, then the rest by activity", async () => {
    const newer = await seedThread({
      messages: [{ sender: "visitor", text: "new" }],
      flags: [{ message: 0, reason: "no_match", createdAt: hoursAgo(1) }],
    });
    const older = await seedThread({
      messages: [{ sender: "visitor", text: "old" }],
      flags: [
        { message: 0, reason: "sensitive_topic", createdAt: hoursAgo(50) },
        { message: 0, reason: "asked_for_human", createdAt: hoursAgo(49) },
      ],
    });
    const quiet = await seedThread({
      updatedAt: new Date().toISOString(),
      messages: [{ sender: "visitor", text: "none" }],
    });
    const mine = [newer.id, older.id, quiet.id];
    const ids = async (view: string) =>
      (
        (await (await get(`/conversations?view=${view}`)).json()) as AdminInboxResponse
      ).conversations
        .map((c) => c.id)
        .filter((id) => mine.includes(id));

    expect(await ids("all")).toEqual([older.id, newer.id, quiet.id]);
    expect(await ids("flagged")).toEqual([older.id, newer.id]);
    const all = (await (await get("/conversations")).json()) as AdminInboxResponse;
    const o = all.conversations.find((c) => c.id === older.id)!;
    expect(o).toMatchObject({ openFlags: 2, lastQuestion: "old", humanMode: false });
    expect(o.reasons.sort()).toEqual(["asked_for_human", "sensitive_topic"]);
    expect(all.conversations.find((c) => c.id === quiet.id)!.reasons).toEqual([]);
    expect((await get("/conversations?view=bogus")).status).toBe(400);
  });

  it("shows which model answered, and today's usage per provider in config order", async () => {
    const { id } = await seedThread({
      messages: [
        { sender: "visitor", text: "q" },
        {
          sender: "assistant",
          text: "a",
          outcome: "answered",
          provider: "groq-qwen",
          model: "qwen/qwen3.8-27b",
        },
        {
          sender: "assistant",
          text: "",
          outcome: "referred",
          reason: "sensitive_topic",
          provider: "groq",
          model: "openai/gpt-oss-120b",
        },
      ],
    });
    const inbox = (await (await get("/conversations")).json()) as AdminInboxResponse;
    expect(inbox.conversations.find((c) => c.id === id)?.lastAnsweredBy).toBe(
      "GPT-OSS 120B via Groq",
    );
    // Only enabled links with a key are listed; the test env has a Groq key and Workers AI.
    expect(inbox.providers.map((p) => p.id)).toEqual(["groq", "workers-ai"]);
    expect(inbox.providers[0]).toMatchObject({ dailyRequests: 90, paused: expect.any(Boolean) });
    const thread = (await (await get(`/conversations/${id}`)).json()) as AdminThreadResponse;
    expect(thread.messages.map((m) => m.answeredBy)).toEqual([
      null,
      "Qwen3.8 27B via Groq",
      "GPT-OSS 120B via Groq",
    ]);
  });

  it("returns a thread with its messages, flags and summary", async () => {
    const { id, messageIds } = await referred();
    const res = await get(`/conversations/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminThreadResponse;
    expect(body.messages.map((m) => m.id)).toEqual(messageIds);
    expect(body.messages[1]).toMatchObject({ outcome: "referred", reason: "sensitive_topic" });
    expect(body.flags).toEqual([
      expect.objectContaining({ messageId: messageIds[1], status: "open", resolution: null }),
    ]);
    expect(body.conversation).toMatchObject({ id, messageCount: 2, openFlags: 1 });
  });

  it("validates thread paths and methods", async () => {
    expect((await get("/conversations/abc")).status).toBe(400);
    expect((await get(`/conversations/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await get("/nope")).status).toBe(404);
    expect((await get(`/conversations/${crypto.randomUUID()}/reply`)).status).toBe(405);
    const del = await handleAdmin(new Request(`${BASE}/me`, { method: "DELETE" }), env, owner);
    expect(del.status).toBe(405);
    expect(del.headers.get("allow")).toBe("GET");
  });

  it("saves a reply as the owner, turns human mode on and closes open flags", async () => {
    const { id } = await referred();
    const res = await post(`/conversations/${id}/reply`, { text: "  Thanks.\nOn a call.  " });
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminThreadResponse;
    expect(body.messages.at(-1)).toMatchObject({ sender: "owner", text: "Thanks.\nOn a call." });
    expect(body.conversation).toMatchObject({ humanMode: true, openFlags: 0 });
    const flags = await flagsOf(id);
    expect(flags).toEqual([expect.objectContaining({ status: "closed", resolution: "replied" })]);
    expect(flags[0].resolved_at).not.toBeNull();
  });

  it("emails a reopen link to the visitor's saved address after a reply", async () => {
    const { id } = await referred();
    await saveNotifyEmail(env.DB, id, "visitor@example.com", new Date().toISOString());
    const { mailer, sent } = fakeMailer();
    const res = await post(`/conversations/${id}/reply`, { text: "Hi" }, {}, { ...owner, mailer });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].kind).toBe("reply_notice");
    expect(sent[0].email.to).toBe("visitor@example.com");
    expect(sent[0].email.text).not.toContain("Hi"); // the reply itself stays on the site
    const token = /\?reopen=([^#\s]+)#ask/.exec(sent[0].email.text)?.[1];
    expect(
      await verifyReopenToken(token, env.VISITOR_COOKIE_SECRET, Math.floor(Date.now() / 1000)),
    ).toBe(id);
  });

  it("sends nothing without a saved email, and still replies when the mailer fails", async () => {
    const { id } = await referred();
    const quiet = fakeMailer();
    expect(
      (await post(`/conversations/${id}/reply`, { text: "Hi" }, {}, { ...owner, ...quiet })).status,
    ).toBe(200);
    expect(quiet.sent).toHaveLength(0);

    const other = await referred();
    await saveNotifyEmail(env.DB, other.id, "v@example.com", new Date().toISOString());
    const failing = fakeMailer(false);
    const res = await post(
      `/conversations/${other.id}/reply`,
      { text: "Hi" },
      {},
      { ...owner, mailer: failing.mailer },
    );
    expect(res.status).toBe(200);
    expect(failing.sent).toHaveLength(1);
  });

  it("refuses cross-site and non-JSON posts, writing nothing", async () => {
    const { id } = await referred();
    const before = await countRows();
    const evil = await post(
      `/conversations/${id}/reply`,
      { text: "x" },
      { origin: "https://evil.example" },
    );
    const form = await post(`/conversations/${id}/reply`, "text=x", {
      "content-type": "application/x-www-form-urlencoded",
    });
    const noOrigin = await handleAdmin(
      new Request(`${BASE}/conversations/${id}/reply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "x" }),
      }),
      env,
      owner,
    );
    for (const res of [evil, form, noOrigin]) expect(res.status).toBe(403);
    expect(await countRows()).toEqual(before);
  });

  it("validates the reply body", async () => {
    const { id } = await referred();
    const path = `/conversations/${id}/reply`;
    expect((await post(path, { text: "   " })).status).toBe(400);
    expect((await post(path, { text: 5 })).status).toBe(400);
    expect((await post(path, [])).status).toBe(400);
    expect((await post(path, "{not json")).status).toBe(400);
    expect((await post(path, { text: "x".repeat(4001) })).status).toBe(413);
    expect((await post(path, { text: "x".repeat(4000) })).status).toBe(200);
    expect((await post(path, { text: "y", pad: "z".repeat(17_000) })).status).toBe(413);
    expect((await post(`/conversations/${crypto.randomUUID()}/reply`, { text: "hi" })).status).toBe(
      404,
    );
  });

  it("dismisses open flags without sending a message", async () => {
    const { id } = await referred();
    const res = await post(`/conversations/${id}/dismiss`, {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as AdminThreadResponse;
    expect(body.messages).toHaveLength(2);
    expect(await flagsOf(id)).toEqual([
      expect.objectContaining({ status: "dismissed", resolution: "dismissed" }),
    ]);
    expect((await post(`/conversations/${crypto.randomUUID()}/dismiss`, {})).status).toBe(404);
  });

  it("hands a thread back to the assistant", async () => {
    const { id } = await seedThread({
      humanMode: true,
      messages: [{ sender: "owner", text: "hi" }],
    });
    const body = (await (
      await post(`/conversations/${id}/handback`, {})
    ).json()) as AdminThreadResponse;
    expect(body.conversation.humanMode).toBe(false);
  });
});
