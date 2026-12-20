import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { loadBankEntries } from "../src/learning/bank";
import type {
  AdminLearningResponse,
  AdminThreadResponse,
  ChipsResponse,
  ThreadResponse,
} from "../src/contract";
import { handleAdmin, type AdminDeps } from "../src/routes/admin";
import { handleThread } from "../src/routes/thread";
import { saveNotifyEmail } from "../src/notify/store";
import { fakeDocEmbed, fakeMailer } from "./helpers";
import { flagsOf, seedThread } from "./seed";

const BASE = "https://chat-portfolio-web.example.workers.dev/api/admin";
const ORIGIN = { origin: "https://chat-portfolio-web.example.workers.dev" };
const { mailer, sent } = fakeMailer();
const owner: AdminDeps = {
  identify: async () => ({ email: "owner@example.com" }),
  mailer,
  embed: fakeDocEmbed,
};
const nobody: AdminDeps = { ...owner, identify: async () => null };

const call = (
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = { ...ORIGIN },
  deps = owner,
) =>
  handleAdmin(
    new Request(BASE + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
    deps,
  );
const post = (path: string, body: unknown, headers?: Record<string, string>, deps = owner) =>
  call("POST", path, body, headers, deps);

const bankCount = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM answer_bank").first<{ n: number }>())!.n;

/** visitor question, assistant answer, owner reply. */
const thread = () =>
  seedThread({
    messages: [
      { sender: "visitor", text: "Does Pat need a visa?" },
      { sender: "assistant", text: "Maybe.", outcome: "answered", sources: ["work-authorization"] },
      { sender: "owner", text: "No, Pat is a citizen." },
    ],
    flags: [{ message: 1, reason: "no_match" }],
  });

describe("save-answer", () => {
  it("saves an owner message to the bank with its model and vector", async () => {
    const { id, messageIds } = await thread();
    const res = await post(`/conversations/${id}/save-answer`, {
      messageId: messageIds[2],
      question: "Does Pat need a visa?",
      answer: "No, Pat is a citizen.",
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT question, model, vector, message_id FROM answer_bank WHERE conversation_id = ?",
    )
      .bind(id)
      .first<{ question: string; model: string; vector: string; message_id: string }>();
    expect(row).toMatchObject({ question: "Does Pat need a visa?", message_id: messageIds[2] });
    expect(row!.model).toContain("qwen3");
    expect(row!.vector.length).toBeGreaterThan(0);
    const data = (await res.json()) as AdminThreadResponse;
    expect(data.messages.map((m) => m.banked)).toEqual([false, false, true]);
  });

  it("404s for visitor, assistant and other conversations' messages, writing nothing", async () => {
    const a = await thread();
    const b = await thread();
    const before = await bankCount();
    for (const messageId of [a.messageIds[0], a.messageIds[1], b.messageIds[2]]) {
      const res = await post(`/conversations/${a.id}/save-answer`, {
        messageId,
        question: "q",
        answer: "a",
      });
      expect(res.status).toBe(404);
    }
    expect(await bankCount()).toBe(before);
  });

  it("rejects an empty question (400) and a 2001-character answer (413)", async () => {
    const { id, messageIds } = await thread();
    const base = { messageId: messageIds[2], question: "q", answer: "a" };
    expect(
      (await post(`/conversations/${id}/save-answer`, { ...base, question: "  " })).status,
    ).toBe(400);
    expect(
      (await post(`/conversations/${id}/save-answer`, { ...base, answer: "x".repeat(2001) }))
        .status,
    ).toBe(413);
    expect(
      (await post(`/conversations/${id}/save-answer`, { ...base, answer: "x".repeat(2000) }))
        .status,
    ).toBe(200);
  });

  it("is 403 for a non-admin and without an Origin header", async () => {
    const { id, messageIds } = await thread();
    const body = { messageId: messageIds[2], question: "q", answer: "a" };
    expect((await post(`/conversations/${id}/save-answer`, body, ORIGIN, nobody)).status).toBe(403);
    expect((await post(`/conversations/${id}/save-answer`, body, {})).status).toBe(403);
  });

  it("503s and writes nothing when embedding fails", async () => {
    const { id, messageIds } = await thread();
    const failing = {
      ...owner,
      embed: async () => {
        throw new Error("ai down");
      },
    };
    const before = await bankCount();
    const res = await post(
      `/conversations/${id}/save-answer`,
      { messageId: messageIds[2], question: "q", answer: "a" },
      ORIGIN,
      failing,
    );
    expect(res.status).toBe(503);
    expect(await bankCount()).toBe(before);
  });
});

describe("correct", () => {
  it("marks the answer wrong, adds the bubble without human mode, closes flags, banks and emails", async () => {
    const { id, messageIds } = await seedThread({
      messages: [
        { sender: "visitor", text: "Does Pat need a visa?" },
        {
          sender: "assistant",
          text: "Maybe.",
          outcome: "answered",
          sources: ["work-authorization"],
        },
      ],
      flags: [{ message: 1, reason: "no_match" }],
    });
    await saveNotifyEmail(env.DB, id, "visitor@example.com", new Date().toISOString());
    sent.length = 0;
    const res = await post(`/conversations/${id}/correct`, {
      messageId: messageIds[1],
      question: "Does Pat need a visa?",
      text: "No: Pat is a citizen.",
      saveToBank: true,
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as AdminThreadResponse;
    expect(data.conversation.humanMode).toBe(false);
    expect(data.messages.map((m) => [m.sender, m.corrected, m.banked])).toEqual([
      ["visitor", false, false],
      ["assistant", true, false],
      ["owner", false, true],
    ]);
    expect((await flagsOf(id)).map((f) => f.resolution)).toEqual(["replied"]);
    expect(sent.map((s) => s.kind)).toEqual(["reply_notice"]);
  });

  it("without saveToBank writes no bank row; an existing human mode stays on", async () => {
    const { id, messageIds } = await seedThread({
      humanMode: true,
      messages: [
        { sender: "visitor", text: "q" },
        { sender: "assistant", text: "wrong", outcome: "answered", sources: ["skills"] },
      ],
    });
    const before = await bankCount();
    const res = await post(`/conversations/${id}/correct`, {
      messageId: messageIds[1],
      question: "q",
      text: "right",
      saveToBank: false,
    });
    expect(((await res.json()) as AdminThreadResponse).conversation.humanMode).toBe(true);
    expect(await bankCount()).toBe(before);
  });

  it("503s with nothing written when embedding fails", async () => {
    const { id, messageIds } = await thread();
    const failing = {
      ...owner,
      embed: async () => {
        throw new Error("ai down");
      },
    };
    const before = await bankCount();
    const res = await post(
      `/conversations/${id}/correct`,
      { messageId: messageIds[1], question: "q", text: "fix", saveToBank: true },
      ORIGIN,
      failing,
    );
    expect(res.status).toBe(503);
    expect(await bankCount()).toBe(before);
    const rows = await env.DB.prepare(
      "SELECT COUNT(*) AS n, SUM(corrected_at IS NOT NULL) AS c FROM messages WHERE conversation_id = ?",
    )
      .bind(id)
      .first<{ n: number; c: number }>();
    expect(rows).toEqual({ n: 3, c: 0 });
  });

  it("404s when it targets an owner message", async () => {
    const { id, messageIds } = await thread();
    const res = await post(`/conversations/${id}/correct`, {
      messageId: messageIds[2],
      question: "q",
      text: "fix",
      saveToBank: false,
    });
    expect(res.status).toBe(404);
  });
});

describe("retire and loadBankEntries", () => {
  it("a retired answer is no longer retrieved or listed", async () => {
    const { id, messageIds } = await thread();
    await post(`/conversations/${id}/save-answer`, {
      messageId: messageIds[2],
      question: "unique question for retire",
      answer: "the answer",
    });
    // dims: the fake embedder gives 2-dimensional vectors; the bundled index has more
    const live = (await loadBankEntries(env.DB, 2)).filter((e) =>
      e.chunk.text.includes("unique question for retire"),
    );
    expect(live).toHaveLength(1);
    expect(live[0].chunk).toMatchObject({ source: "owner-verified", title: "Answer from Pat" });
    expect(await loadBankEntries(env.DB, 3)).not.toContain(live[0]); // other dims skipped

    const learning = (await (await call("GET", "/learning")).json()) as AdminLearningResponse;
    const answer = learning.answers.find((a) => a.question === "unique question for retire")!;
    const res = await post(`/answers/${answer.id}/retire`, {});
    expect(res.status).toBe(200);
    expect((await loadBankEntries(env.DB, 2)).some((e) => e.chunk.id === `bank:${answer.id}`)).toBe(
      false,
    );
    expect(
      ((await res.json()) as AdminLearningResponse).answers.some((a) => a.id === answer.id),
    ).toBe(false);
    expect((await post(`/answers/${answer.id}/retire`, {})).status).toBe(404);
    expect((await post("/answers/nope/retire", {})).status).toBe(400);
  });
});

describe("chips", () => {
  const put = (chips: unknown) => call("PUT", "/chips", { chips });

  it("rejects 8 chips, duplicates and bad shapes", async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ question: `q${i}`, topic: null }));
    expect((await put(many)).status).toBe(400);
    expect(
      (
        await put([
          { question: "Same?", topic: null },
          { question: "same?", topic: null },
        ])
      ).status,
    ).toBe(400);
    expect((await put([{ question: "", topic: null }])).status).toBe(400);
    expect((await put([{ question: "x".repeat(121), topic: null }])).status).toBe(400);
    expect((await put([{ question: "ok", topic: "t".repeat(25) }])).status).toBe(400);
  });

  it("replaces the list in order and serves it publicly with a 5 minute cache", async () => {
    const res = await put([
      { question: " First? ", topic: " Work " },
      { question: "Second?", topic: "" },
    ]);
    expect(res.status).toBe(200);
    const pub = await exports.default.fetch("https://example.com/api/chips");
    expect(pub.headers.get("cache-control")).toBe("public, max-age=300");
    expect(((await pub.json()) as ChipsResponse).chips).toEqual([
      { question: "First?", topic: "Work" },
      { question: "Second?", topic: null },
    ]);
    await put([]);
    const empty = await exports.default.fetch("https://example.com/api/chips");
    expect(await empty.json()).toEqual({ chips: [] });
    expect(
      (await exports.default.fetch("https://example.com/api/chips", { method: "POST" })).status,
    ).toBe(405);
  });
});

describe("visitor thread", () => {
  it("shows corrected answers and resolves bank sources, retired ones too", async () => {
    const { id, visitor, messageIds } = await thread();
    const bankId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO answer_bank (id, question, answer, model, vector, created_at, retired_at) VALUES (?, 'q', 'a', 'm', 'AAAA', ?, ?)",
      ).bind(bankId, "2026-12-01T00:00:00.000Z", "2026-12-02T00:00:00.000Z"),
      env.DB.prepare("UPDATE messages SET corrected_at = ?, sources = ? WHERE id = ?").bind(
        "2026-12-03T00:00:00.000Z",
        JSON.stringify([`bank:${bankId}`]),
        messageIds[1],
      ),
    ]);
    const res = await handleThread(
      new Request(`https://example.com/api/thread?id=${id}`, {
        headers: { cookie: visitor.cookie },
      }),
      env,
    );
    const data = (await res.json()) as ThreadResponse;
    expect(data.messages[1].corrected).toBe(true);
    expect(data.messages[0].corrected).toBe(false);
    expect(data.messages[1].sources).toMatchObject([{ source: "owner-verified" }]);
  });
});
