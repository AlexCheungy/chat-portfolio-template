import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { ThreadResponse } from "../src/contract";
import type { KbIndex } from "../src/kb/types";
import fixtures from "../kb-eval/fixtures.index.json";
import { loadIndex } from "../src/kb/retrieve";
import { handleThread, toThreadMessage } from "../src/routes/thread";
import { knownVisitor, seedThread } from "./seed";

const get = (id: string, cookie?: string) =>
  handleThread(
    new Request(`https://example.com/api/thread?id=${id}`, {
      headers: cookie ? { cookie } : {},
    }),
    env,
  );

describe("toThreadMessage", () => {
  it("resolves cited chunks from the index and drops ones that are gone", () => {
    const index = loadIndex(fixtures as unknown as KbIndex);
    const row = {
      id: "m1",
      sender: "assistant",
      text: "Yes.",
      outcome: "answered",
      reason: null,
      sources: JSON.stringify(["work-authorization", "gone-from-kb"]),
      top_score: 0.65,
      corrected_at: null,
      created_at: "2026-12-01T00:00:00.000Z",
      provider: null,
      model: null,
    } as unknown as Parameters<typeof toThreadMessage>[0];
    const msg = toThreadMessage(row, new Map(index.entries.map((e) => [e.chunk.id, e.chunk])));
    expect(msg.sources).toEqual([
      expect.objectContaining({ chunkId: "work-authorization", match: 3 }),
    ]);
  });
});

describe("GET /api/thread (real local D1)", () => {
  it("returns the visitor's own thread with sources resolved from the index", async () => {
    const { id, visitor, messageIds } = await seedThread({
      humanMode: true,
      messages: [
        { sender: "visitor", text: "Visa?" },
        {
          sender: "assistant",
          text: "Yes.",
          outcome: "answered",
          sources: ["work-authorization", "gone-from-kb"],
          topScore: 0.65,
        },
        { sender: "visitor", text: "Salary?" },
        { sender: "assistant", text: "", outcome: "referred", reason: "sensitive_topic" },
        { sender: "owner", text: "Let's talk.\nOn a call." },
      ],
    });
    const res = await get(id, visitor.cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ThreadResponse;
    expect(body.threadId).toBe(id);
    expect(body.humanMode).toBe(true);
    expect(body.messages.map((m) => m.id)).toEqual(messageIds);
    expect(body.messages.map((m) => m.sender)).toEqual([
      "visitor",
      "assistant",
      "visitor",
      "assistant",
      "owner",
    ]);
    // The shipped index is empty until you ingest kb/, so no cited chunk resolves here;
    // "resolves cited chunks" below checks the lookup itself.
    expect(body.messages[1].sources).toEqual([]);
    expect(body.messages[3]).toMatchObject({ outcome: "referred", reason: "sensitive_topic" });
    expect(body.messages[4]).toMatchObject({ text: "Let's talk.\nOn a call.", outcome: null });
  });

  it("labels answered rows with their model, and leaves older and referred rows unlabelled", async () => {
    const { id, visitor } = await seedThread({
      messages: [
        { sender: "visitor", text: "q" },
        {
          sender: "assistant",
          text: "a",
          outcome: "answered",
          provider: "groq",
          model: "openai/gpt-oss-120b",
        },
        { sender: "assistant", text: "b", outcome: "answered" }, // saved before Phase 12
        {
          sender: "assistant",
          text: "",
          outcome: "referred",
          reason: "no_match",
          provider: "groq",
          model: "openai/gpt-oss-120b",
        },
      ],
    });
    const body = (await (await get(id, visitor.cookie)).json()) as ThreadResponse;
    expect(body.messages.map((m) => m.answeredBy)).toEqual([
      null,
      "GPT-OSS 120B via Groq",
      null,
      null,
    ]);
  });

  it("returns 404 for someone else's thread, no cookie, or an unknown id", async () => {
    const { id } = await seedThread({ messages: [{ sender: "visitor", text: "hi" }] });
    const stranger = await knownVisitor();
    expect((await get(id, stranger.cookie)).status).toBe(404);
    expect((await get(id)).status).toBe(404);
    expect((await get(crypto.randomUUID(), stranger.cookie)).status).toBe(404);
  });

  it("returns 400 for a malformed id and 405 for a POST through the router", async () => {
    expect((await get("abc")).status).toBe(400);
    const res = await exports.default.fetch("https://example.com/api/thread?id=x", {
      method: "POST",
    });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
  });

  it("enforces the per-IP limiter under its own key, before any D1 read", async () => {
    const limiter = { limit: vi.fn(async () => ({ success: false })) };
    const testEnv = new Proxy(env, {
      get: (target, key) => (key === "IP_LIMITER" ? limiter : Reflect.get(target, key)),
    });
    const req = new Request(`https://example.com/api/thread?id=${crypto.randomUUID()}`, {
      headers: { "cf-connecting-ip": "203.0.113.9" },
    });
    expect((await handleThread(req, testEnv)).status).toBe(429);
    expect(limiter.limit).toHaveBeenCalledWith({ key: "thread:203.0.113.9" });
  });
});
