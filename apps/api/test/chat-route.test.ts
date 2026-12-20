import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { CHAT } from "../src/chat/config";
import type { ChatEvent } from "../src/contract";
import { withChain } from "../src/llm/fallback";
import { LlmError, type LlmProvider } from "../src/llm/groq";
import { handleChat, type ChatDeps } from "../src/routes/chat";
import { fakeEmbed, fakeLlm, fakeMailer, testIndex } from "./helpers";
import { knownVisitor, seedThread } from "./seed";

function makeDeps(llm: LlmProvider) {
  const verifyTurnstile = vi.fn(async (token: string) => token === "ok");
  const deps: ChatDeps = {
    name: "Pat",
    index: testIndex,
    embedQuery: fakeEmbed,
    chain: async () => llm,
    verifyTurnstile,
    mailer: fakeMailer().mailer,
  };
  return { deps, verifyTurnstile };
}

function chatRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://example.com/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function call(request: Request, deps: ChatDeps, testEnv: Env = env) {
  const ctx = createExecutionContext();
  const res = await handleChat(request, testEnv, ctx, deps);
  const text = await res.text();
  await waitOnExecutionContext(ctx);
  const events =
    res.headers.get("content-type")?.startsWith("text/event-stream") && text
      ? (text
          .split("\n\n")
          .filter(Boolean)
          .map((frame) => JSON.parse(frame.slice(6))) as ChatEvent[])
      : [];
  return { res, text, events };
}

const types = (events: ChatEvent[]) => events.map((e) => e.type);
const today = () => new Date().toISOString().slice(0, 10);

describe("POST /api/chat (real local D1)", () => {
  it("asks a new visitor without a token to verify, and stores nothing", async () => {
    const { deps } = makeDeps(fakeLlm().llm);
    const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM visitors").first<{
      n: number;
    }>();
    const { res, text } = await call(
      chatRequest({ question: "Is Pat a citizen?", threadId: null }),
      deps,
    );
    expect(res.status).toBe(403);
    expect(JSON.parse(text)).toEqual({ error: "verification_failed" });
    const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM visitors").first<{ n: number }>();
    expect(after!.n).toBe(before!.n);
  });

  it("rejects a token Turnstile fails", async () => {
    const { deps } = makeDeps(fakeLlm().llm);
    const req = chatRequest({
      question: "Is Pat a citizen?",
      threadId: null,
      turnstileToken: "bad",
    });
    expect((await call(req, deps)).res.status).toBe(403);
  });

  it("answers a verified new visitor, sets the cookie, saves the turn, then reuses the cookie", async () => {
    const { llm } = fakeLlm(["ANSWER 1\nPat is ", "a US citizen."], ["ANSWER 1\nStill yes."]);
    const { deps, verifyTurnstile } = makeDeps(llm);
    const req = chatRequest({
      question: "Is Pat a US citizen?",
      threadId: null,
      turnstileToken: "ok",
    });
    const { res, events } = await call(req, deps);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(
      /^vid=[0-9a-f-]{36}\.[\w-]+; Path=\/api; .*HttpOnly; Secure; SameSite=Lax$/,
    );
    expect(types(events)).toEqual(["thread", "token", "token", "token", "sources", "done"]);

    const threadId = (events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    const rows = await env.DB.prepare(
      "SELECT sender, text, outcome, sources, tokens FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid",
    )
      .bind(threadId)
      .all();
    expect(rows.results).toEqual([
      {
        sender: "visitor",
        text: "Is Pat a US citizen?",
        outcome: null,
        sources: null,
        tokens: null,
      },
      {
        sender: "assistant",
        text: "Pat is a US citizen.",
        outcome: "answered",
        sources: '["work-authorization"]',
        tokens: 100,
      },
    ]);

    // Second question: cookie, same thread, no token, no Turnstile call, no new cookie.
    const cookie = setCookie.split(";")[0];
    const again = await call(
      chatRequest({ question: "Is Pat a citizen today?", threadId }, { cookie }),
      deps,
    );
    expect(again.res.status).toBe(200);
    expect(again.res.headers.get("set-cookie")).toBeNull();
    expect(again.events[0]).toEqual({ type: "thread", threadId });
    expect(verifyTurnstile).toHaveBeenCalledOnce();
  });

  it("treats a forged cookie as a new visitor", async () => {
    const { deps } = makeDeps(fakeLlm().llm);
    const req = chatRequest(
      { question: "Is Pat a citizen?", threadId: null },
      { cookie: `vid=${crypto.randomUUID()}.AAAA` },
    );
    expect((await call(req, deps)).res.status).toBe(403);
  });

  it("starts a new thread when the visitor sends someone else's thread id", async () => {
    const a = await knownVisitor();
    const b = await knownVisitor();
    const { deps } = makeDeps(fakeLlm(["NONE"], ["NONE"]).llm);
    const first = await call(
      chatRequest({ question: "Where did Pat study?", threadId: null }, { cookie: a.cookie }),
      deps,
    );
    const threadA = (first.events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    const second = await call(
      chatRequest({ question: "Where did Pat study?", threadId: threadA }, { cookie: b.cookie }),
      deps,
    );
    const threadB = (second.events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    expect(threadB).not.toBe(threadA);
  });

  it("refers a guarded question and opens a flag", async () => {
    const v = await knownVisitor();
    const { llm, calls } = fakeLlm();
    const { deps } = makeDeps(llm);
    const { events } = await call(
      chatRequest(
        { question: "What salary is Pat expecting?", threadId: null },
        { cookie: v.cookie },
      ),
      deps,
    );
    expect(types(events)).toEqual(["thread", "referred", "done"]);
    expect(calls).toHaveLength(0);
    const threadId = (events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    const flag = await env.DB.prepare("SELECT reason, status FROM flags WHERE conversation_id = ?")
      .bind(threadId)
      .first();
    expect(flag).toEqual({ reason: "sensitive_topic", status: "open" });
  });

  it("refers with budget_exhausted when every provider is spent, and sends no label", async () => {
    const v = await knownVisitor();
    const { deps } = makeDeps(withChain([{ provider: fakeLlm().llm, spent: true }]));
    const { events } = await call(
      chatRequest({ question: "Is Pat a citizen?", threadId: null }, { cookie: v.cookie }),
      deps,
    );
    expect(events[1]).toMatchObject({ type: "referred", reason: "budget_exhausted" });
    expect(events.at(-1)).toEqual(expect.objectContaining({ type: "done", answeredBy: null }));
    const threadId = (events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    const flag = await env.DB.prepare("SELECT reason FROM flags WHERE conversation_id = ?")
      .bind(threadId)
      .first();
    expect(flag).toEqual({ reason: "budget_exhausted" });
  });

  it("enforces the per-visitor daily cap", async () => {
    const v = await knownVisitor();
    const thread = crypto.randomUUID();
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    await env.DB.prepare(
      "INSERT INTO conversations (id, visitor_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
    )
      .bind(thread, v.id, hourAgo)
      .run();
    await env.DB.batch(
      Array.from({ length: CHAT.visitorPerDay }, () =>
        env.DB.prepare(
          "INSERT INTO messages (id, conversation_id, sender, text, created_at) VALUES (?, ?, 'visitor', 'q', ?)",
        ).bind(crypto.randomUUID(), thread, hourAgo),
      ),
    );
    const { deps } = makeDeps(fakeLlm().llm);
    const { res, text } = await call(
      chatRequest({ question: "Is Pat a citizen?", threadId: null }, { cookie: v.cookie }),
      deps,
    );
    expect(res.status).toBe(429);
    expect(JSON.parse(text)).toEqual({ error: "rate_limited" });
  });

  it("enforces the per-IP limiter", async () => {
    const limiter = { limit: vi.fn(async () => ({ success: false })) };
    const testEnv = new Proxy(env, {
      get: (target, key) => (key === "IP_LIMITER" ? limiter : Reflect.get(target, key)),
    });
    const { deps } = makeDeps(fakeLlm().llm);
    const req = chatRequest(
      { question: "q", threadId: null },
      { "cf-connecting-ip": "203.0.113.9" },
    );
    expect((await call(req, deps, testEnv)).res.status).toBe(429);
    expect(limiter.limit).toHaveBeenCalledWith({ key: "203.0.113.9" });
  });

  it("validates the request before anything else", async () => {
    const { deps } = makeDeps(fakeLlm().llm);
    const cases: [Request, number][] = [
      [chatRequest("{nope"), 400],
      [
        new Request("https://example.com/api/chat", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: "{}",
        }),
        400,
      ],
      [chatRequest({ question: "", threadId: null }), 400],
      [chatRequest({ question: "x".repeat(501), threadId: null }), 413],
      [chatRequest({ question: "q", threadId: "not-a-uuid" }), 400],
      [chatRequest({ question: "q", threadId: null, turnstileToken: 5 }), 400],
      [chatRequest(null), 400],
    ];
    for (const [req, status] of cases) expect((await call(req, deps)).res.status).toBe(status);
  });

  it("returns 405 with Allow: POST for a GET", async () => {
    const res = await exports.default.fetch("https://example.com/api/chat");
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("sends error unavailable and saves an error row when every provider is down", async () => {
    const v = await knownVisitor();
    const { deps } = makeDeps(fakeLlm(new LlmError("unavailable", "groq 500: secret detail")).llm);
    const { events } = await call(
      chatRequest({ question: "Is Pat a citizen?", threadId: null }, { cookie: v.cookie }),
      deps,
    );
    expect(events.slice(1)).toEqual([{ type: "error", error: "unavailable" }]);
    const threadId = (events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    const row = await env.DB.prepare(
      "SELECT outcome FROM messages WHERE conversation_id = ? AND sender = 'assistant'",
    )
      .bind(threadId)
      .first();
    expect(row).toEqual({ outcome: "error" });
  });
});

describe("POST /api/chat provider fallback (real local D1)", () => {
  const ask = async (deps: ChatDeps) => {
    const v = await knownVisitor();
    return call(
      chatRequest({ question: "Is Pat a citizen?", threadId: null }, { cookie: v.cookie }),
      deps,
    );
  };
  const outcomeOf = (events: ChatEvent[]) =>
    env.DB.prepare(
      "SELECT outcome FROM messages WHERE conversation_id = ? AND sender = 'assistant'",
    )
      .bind((events[0] as Extract<ChatEvent, { type: "thread" }>).threadId)
      .first();
  const named = (llm: LlmProvider, id: string, model: string): LlmProvider => ({
    ...llm,
    id,
    model,
  });

  it("a Groq outage is answered by the next link with no visitor-facing error", async () => {
    const onFailure = vi.fn();
    const llm = withChain(
      [
        { provider: fakeLlm(new LlmError("unavailable", "groq 503: x")).llm, spent: false },
        { provider: fakeLlm(["ANSWER 1\nPat is ", "a US citizen."]).llm, spent: false },
      ],
      { onFailure },
    );
    const { events } = await ask(makeDeps(llm).deps);
    expect(types(events)).not.toContain("error");
    expect(types(events)).toEqual(expect.arrayContaining(["thread", "token", "sources", "done"]));
    expect(await outcomeOf(events)).toEqual({ outcome: "answered" });
    expect(onFailure).toHaveBeenCalledOnce();
  });

  it("saves provider and model, counts usage, and labels the answer", async () => {
    const day = today();
    const before = await env.DB.prepare(
      "SELECT requests FROM provider_usage_daily WHERE day = ? AND provider = 'groq-qwen'",
    )
      .bind(day)
      .first<{ requests: number }>();
    const llm = withChain([
      {
        provider: named(fakeLlm(["ANSWER 1\nYes."]).llm, "groq-qwen", "qwen/qwen3.8-27b"),
        spent: false,
      },
    ]);
    const { events } = await ask(makeDeps(llm).deps);
    const threadId = (events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    const row = await env.DB.prepare(
      "SELECT provider, model FROM messages WHERE conversation_id = ? AND sender = 'assistant'",
    )
      .bind(threadId)
      .first();
    expect(row).toEqual({ provider: "groq-qwen", model: "qwen/qwen3.8-27b" });
    const after = await env.DB.prepare(
      "SELECT requests, tokens FROM provider_usage_daily WHERE day = ? AND provider = 'groq-qwen'",
    )
      .bind(day)
      .first<{ requests: number; tokens: number }>();
    expect(after?.requests).toBe((before?.requests ?? 0) + 1);
    expect(events.at(-1)).toEqual(
      expect.objectContaining({ type: "done", answeredBy: "Qwen3.8 27B via Groq" }),
    );
  });

  it("a spent first link is skipped and the next one serves", async () => {
    const first = fakeLlm(); // any call throws
    const llm = withChain([
      { provider: first.llm, spent: true },
      { provider: fakeLlm(["ANSWER 1\nYes."]).llm, spent: false },
    ]);
    const { events } = await ask(makeDeps(llm).deps);
    expect(first.calls).toHaveLength(0);
    expect(await outcomeOf(events)).toEqual({ outcome: "answered" });
  });
});

describe("POST /api/chat in human mode (real local D1)", () => {
  it("sends the message to the owner without calling the model, and keeps one open flag", async () => {
    const v = await knownVisitor();
    const { id } = await seedThread({
      visitorId: v.id,
      humanMode: true,
      messages: [{ sender: "owner", text: "Happy to talk." }],
    });
    const { llm, calls } = fakeLlm(); // throws "unexpected LLM call" if the model is asked
    const { deps } = makeDeps(llm);
    for (const question of ["Is Pat a citizen?", "And a second note"]) {
      const { events } = await call(
        chatRequest({ question, threadId: id }, { cookie: v.cookie }),
        deps,
      );
      expect(types(events)).toEqual(["thread", "referred", "done"]);
      expect(events[1]).toMatchObject({ reason: "follow_up" });
    }
    expect(calls).toHaveLength(0);
    const rows = await env.DB.prepare(
      "SELECT sender, outcome, reason FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid",
    )
      .bind(id)
      .all();
    expect(rows.results.slice(1)).toEqual([
      { sender: "visitor", outcome: null, reason: null },
      { sender: "assistant", outcome: "referred", reason: "follow_up" },
      { sender: "visitor", outcome: null, reason: null },
      { sender: "assistant", outcome: "referred", reason: "follow_up" },
    ]);
    const flags = await env.DB.prepare(
      "SELECT reason FROM flags WHERE conversation_id = ? AND status = 'open'",
    )
      .bind(id)
      .all();
    expect(flags.results).toEqual([{ reason: "follow_up" }]);
  });

  it("never lets a visitor post as the owner", async () => {
    const v = await knownVisitor();
    const { llm } = fakeLlm(["ANSWER 1\nYes."]);
    const { deps } = makeDeps(llm);
    const { events } = await call(
      chatRequest(
        { question: "Is Pat a citizen?", threadId: null, sender: "owner" },
        { cookie: v.cookie },
      ),
      deps,
    );
    const threadId = (events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;
    const senders = await env.DB.prepare("SELECT sender FROM messages WHERE conversation_id = ?")
      .bind(threadId)
      .all();
    expect(senders.results.map((r) => r.sender).sort()).toEqual(["assistant", "visitor"]);
  });

  describe("owner alert email", () => {
    const ask = (question: string, cookie: string, threadId: string | null, deps: ChatDeps) =>
      call(chatRequest({ question, threadId }, { cookie }), deps);
    const threadOf = (events: ChatEvent[]) =>
      (events[0] as Extract<ChatEvent, { type: "thread" }>).threadId;

    it("emails the owner once for a thread's first open flag, with the admin link", async () => {
      const v = await knownVisitor();
      const { mailer, sent } = fakeMailer();
      const { deps } = makeDeps(fakeLlm().llm);
      deps.mailer = mailer;
      const first = await ask("What salary is Pat expecting?", v.cookie, null, deps);
      const threadId = threadOf(first.events);
      expect(sent).toHaveLength(1);
      expect(sent[0].kind).toBe("owner_alert");
      expect(sent[0].email.to).toBe("owner@example.com");
      expect(sent[0].email.subject).toBe("New flag: sensitive_topic");
      expect(sent[0].email.text).toContain(`/admin/#${threadId}`);
      // A second referral while the first flag is still open: no new email.
      await ask("And the salary range?", v.cookie, threadId, deps);
      expect(sent).toHaveLength(1);
    });

    it("sends nothing for an answered turn", async () => {
      const v = await knownVisitor();
      const { mailer, sent } = fakeMailer();
      const { deps } = makeDeps(fakeLlm(["ANSWER 1\nYes, he is."]).llm);
      deps.mailer = mailer;
      await ask("Is Pat a citizen?", v.cookie, null, deps);
      expect(sent).toHaveLength(0);
    });

    it("alerts on the first human-mode follow-up only", async () => {
      const { id, visitor } = await seedThread({
        humanMode: true,
        messages: [
          { sender: "visitor", text: "Salary?" },
          { sender: "owner", text: "Let's talk." },
        ],
      });
      const { mailer, sent } = fakeMailer();
      const { deps } = makeDeps(fakeLlm().llm);
      deps.mailer = mailer;
      await ask("Thanks, when?", visitor.cookie, id, deps);
      await ask("Tuesday works?", visitor.cookie, id, deps);
      expect(sent.map((s) => s.email.subject)).toEqual(["New flag: follow_up"]);
    });

    it("still finishes the turn when the mailer fails", async () => {
      const v = await knownVisitor();
      const { deps } = makeDeps(fakeLlm().llm);
      deps.mailer = { send: async () => Promise.reject(new Error("boom")) };
      const { events } = await ask("What salary is Pat expecting?", v.cookie, null, deps);
      expect(types(events)).toEqual(["thread", "referred", "done"]);
    });
  });
});
