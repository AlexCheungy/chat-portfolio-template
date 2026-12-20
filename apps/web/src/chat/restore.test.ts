import { describe, expect, it } from "vitest";
import type { ThreadMessage } from "../contract";
import { initialState, reducer } from "./reducer";
import { newOwnerMessages, shouldPoll, toMessages } from "./restore";

const row = (over: Partial<ThreadMessage> & Pick<ThreadMessage, "id" | "sender">): ThreadMessage => ({
  text: "",
  outcome: null,
  reason: null,
  sources: [],
  corrected: false,
  answeredBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  ...over,
});

const rows: ThreadMessage[] = [
  row({ id: "v1", sender: "visitor", text: "Visa?" }),
  row({ id: "a1", sender: "assistant", text: "No.", outcome: "answered" }),
  row({ id: "v2", sender: "visitor", text: "Salary?" }),
  row({ id: "a2", sender: "assistant", outcome: "referred", reason: "sensitive_topic" }),
  row({ id: "a3", sender: "assistant", outcome: "error" }),
  row({ id: "a4", sender: "assistant", outcome: "stopped" }),
  row({ id: "o1", sender: "owner", text: "Let's talk." }),
];

describe("toMessages", () => {
  it("carries answeredBy onto answers", () => {
    const [m] = toMessages([row({ id: "a", sender: "assistant", text: "x", outcome: "answered", answeredBy: "GPT-OSS 120B via Groq" })], new Set(), 2);
    expect(m).toMatchObject({ kind: "answer", answeredBy: "GPT-OSS 120B via Groq" });
  });

  it("maps each sender and outcome, skipping errors and empty stopped turns", () => {
    const messages = toMessages(rows, new Set(), 2);
    expect(messages.map((m) => `${m.kind}:${m.id}`)).toEqual([
      "visitor:v1",
      "answer:a1",
      "visitor:v2",
      "referral:a2",
      "owner:o1",
    ]);
    expect(messages[1]).toMatchObject({ text: "No.", streaming: false });
    expect(messages[3]).toMatchObject({ reason: "sensitive_topic", replyWithinDays: 2, notify: "idle" });
    expect(messages[4]).toMatchObject({ seen: false });
  });

  it("carries corrected onto the answer", () => {
    const [answer] = toMessages([row({ id: "a9", sender: "assistant", text: "Hm.", outcome: "answered", corrected: true })], new Set(), 2);
    expect(answer).toMatchObject({ kind: "answer", corrected: true });
  });

  it("marks owner replies already seen", () => {
    expect(toMessages(rows, new Set(["o1"]), 2).at(-1)).toMatchObject({ kind: "owner", seen: true });
  });

  it("shows the referral's email form as done when the server has an email saved", () => {
    expect(toMessages(rows, new Set(), 2, true)[3]).toMatchObject({ kind: "referral", notify: "done" });
  });
});

describe("newOwnerMessages", () => {
  it("returns only owner rows the thread doesn't show yet", () => {
    const state = reducer(initialState(), {
      type: "restore",
      threadId: "t",
      humanMode: true,
      messages: toMessages(rows, new Set(), 2),
    });
    const next = [...rows, row({ id: "o2", sender: "owner", text: "One more." }), row({ id: "v9", sender: "visitor", text: "x" })];
    expect(newOwnerMessages(state, next, new Set()).map((m) => m.id)).toEqual(["o2"]);
  });
});

describe("shouldPoll", () => {
  const restored = (messages: ThreadMessage[], humanMode = false) =>
    reducer(initialState(), { type: "restore", threadId: "t", humanMode, messages: toMessages(messages, new Set(), 2) });

  it("polls only when a reply could arrive", () => {
    expect(shouldPoll(initialState())).toBe(false);
    expect(shouldPoll(restored(rows.slice(0, 2)))).toBe(false);
    expect(shouldPoll(restored(rows.slice(0, 4)))).toBe(true);
    expect(shouldPoll(restored([rows[6]]))).toBe(true);
    expect(shouldPoll(restored([], true))).toBe(true);
  });
});
