import { describe, expect, it } from "vitest";
import type { ChatEvent, ChatSource } from "../contract";
import { initialState, reducer, type Action, type ChatState } from "./reducer";

const run = (state: ChatState, ...actions: Action[]) => actions.reduce(reducer, state);
const ev = (event: ChatEvent): Action => ({ type: "event", event });
const source: ChatSource = { chunkId: "a#0", entryId: "a", title: "A", heading: null, asOf: "2026-01-01", source: "resume", match: 3 };

describe("chat reducer: restore, poll, human mode", () => {
  const owner = { kind: "owner" as const, id: "o1", text: "Hi", seen: false };

  it("restore sets the thread, human mode, messages and seq", () => {
    const s = reducer(initialState(), {
      type: "restore",
      threadId: "t1",
      humanMode: true,
      messages: [{ kind: "visitor", id: "v", text: "q" }, owner],
    });
    expect(s).toMatchObject({ threadId: "t1", humanMode: true, seq: 2, phase: "idle" });
    expect(s.messages).toHaveLength(2);
  });

  it("poll appends owner replies and updates human mode", () => {
    const s = reducer(initialState(), { type: "poll", humanMode: true, messages: [owner] });
    expect(s.humanMode).toBe(true);
    expect(s.messages).toEqual([owner]);
  });

  it("poll leaves a streaming state alone", () => {
    const streaming = reducer(initialState(), { type: "send", question: "q" });
    expect(reducer(streaming, { type: "poll", humanMode: true, messages: [owner] })).toBe(streaming);
  });

  it("a follow_up referral turns human mode on", () => {
    const s = run(
      initialState(),
      { type: "send", question: "thanks" },
      ev({ type: "referred", reason: "follow_up", replyWithinDays: 2 }),
    );
    expect(s.humanMode).toBe(true);
    expect(s.messages.at(-1)).toMatchObject({ kind: "referral", reason: "follow_up" });
  });
});

describe("chat reducer", () => {
  it("done carries the answering model onto the answer", () => {
    const s = run(
      initialState(),
      { type: "send", question: "q" },
      ev({ type: "token", text: "Hi" }),
      ev({ type: "done", messageId: "x", answeredBy: "GPT-OSS 120B via Groq" }),
    );
    expect(s.messages.at(-1)).toMatchObject({ kind: "answer", answeredBy: "GPT-OSS 120B via Groq" });
  });

  it("send -> streaming -> done leaves a finished answer with sources", () => {
    const s = run(
      initialState(),
      { type: "send", question: "q" },
      ev({ type: "thread", threadId: "t1" }),
      ev({ type: "token", text: "Hel" }),
      ev({ type: "token", text: "lo" }),
      ev({ type: "sources", sources: [source] }),
      ev({ type: "done", messageId: "x", answeredBy: null }),
    );
    expect(s.phase).toBe("idle");
    expect(s.threadId).toBe("t1");
    expect(s.messages.map((m) => m.kind)).toEqual(["visitor", "answer"]);
    expect(s.messages[1]).toMatchObject({ text: "Hello", streaming: false, sources: [source] });
  });

  it("referred replaces the in-progress answer", () => {
    const s = run(
      initialState(),
      { type: "send", question: "salary?" },
      ev({ type: "referred", reason: "sensitive_topic", replyWithinDays: 2 }),
      ev({ type: "done", messageId: "x", answeredBy: null }),
    );
    expect(s.messages.map((m) => m.kind)).toEqual(["visitor", "referral"]);
    expect(s.phase).toBe("idle");
  });

  it("error keeps the question so retry can resend it", () => {
    const s = run(initialState(), { type: "send", question: "hello" }, ev({ type: "error", error: "unavailable" }));
    expect(s.messages.at(-1)).toMatchObject({ kind: "error", error: "unavailable", question: "hello" });
    const retried = reducer(s, { type: "retry" });
    expect(retried.phase).toBe("streaming");
    expect(retried.messages.at(-1)?.kind).toBe("answer");
  });

  it("a budget_exhausted referral switches to leave mode, and a later answer switches back", () => {
    const paused = run(
      initialState(),
      { type: "send", question: "q" },
      ev({ type: "referred", reason: "budget_exhausted", replyWithinDays: 2 }),
      ev({ type: "done", messageId: "x", answeredBy: null }),
    );
    expect(paused.mode).toBe("leave_question");
    const other = run(initialState(), { type: "send", question: "q" }, ev({ type: "referred", reason: "no_match", replyWithinDays: 2 }));
    expect(other.mode).toBe("normal");
    const resumed = run(paused, { type: "send", question: "again" }, ev({ type: "token", text: "Hi" }));
    expect(resumed.mode).toBe("normal");
  });

  it("a send in leave mode still asks the server", () => {
    const s = run(initialState("leave_question"), { type: "send", question: "hi" });
    expect(s.phase).toBe("streaming");
    expect(s.messages.map((m) => m.kind)).toEqual(["visitor", "answer"]);
  });

  it("stop keeps streamed text and drops an empty answer", () => {
    const partial = run(initialState(), { type: "send", question: "q" }, ev({ type: "token", text: "ab" }), { type: "stopped" });
    expect(partial.messages.at(-1)).toMatchObject({ text: "ab", streaming: false });
    const empty = run(initialState(), { type: "send", question: "q" }, { type: "stopped" });
    expect(empty.messages.map((m) => m.kind)).toEqual(["visitor"]);
  });

  it("markSeen and notify update only the targeted message", () => {
    const seeded = reducer(initialState(), {
      type: "seed",
      messages: [
        { kind: "referral", id: "r", reason: "no_match", replyWithinDays: 2, notify: "idle" },
        { kind: "owner", id: "o", text: "hi", seen: false },
      ],
    });
    const s = run(seeded, { type: "markSeen", id: "o" }, { type: "notify", id: "r", state: "done" });
    expect(s.messages[1]).toMatchObject({ seen: true });
    expect(s.messages[0]).toMatchObject({ notify: "done" });
  });
});
