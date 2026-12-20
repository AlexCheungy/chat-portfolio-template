// Shared fakes for the chat tests.
import { loadIndex } from "../src/kb/retrieve";
import type { IndexChunk } from "../src/kb/types";
import { encodeVector, normalize } from "../src/kb/vectors";
import { LlmError, type LlmMessage, type LlmProvider } from "../src/llm/groq";
import type { Email, Mailer } from "../src/notify/mailer";

export function streamOf(...pieces: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(encoder.encode(piece));
      controller.close();
    },
  });
}

/** Each reply is the text chunks of one model call, or an error that call throws. */
export function fakeLlm(...replies: (string[] | LlmError)[]) {
  const calls: LlmMessage[][] = [];
  const llm: LlmProvider = {
    id: "fake",
    label: "fake via test",
    model: "fake",
    async *stream(messages) {
      calls.push(messages);
      const reply = replies.shift();
      if (!reply) throw new Error("unexpected LLM call");
      if (reply instanceof LlmError) throw reply;
      for (const text of reply) yield { text };
      yield { usageTokens: 100 };
    },
  };
  return { llm, calls };
}

export function chunk(id: string, vector: number[]): IndexChunk {
  return {
    id,
    entryId: id,
    title: id,
    heading: null,
    kind: "faq",
    asOf: "2026-01",
    tags: [],
    source: "owner-confirmed",
    text: `text of ${id}`,
    vector: encodeVector(normalize(vector)),
  };
}

export const testIndex = loadIndex({
  version: 1,
  model: "test",
  pooling: "none",
  queryPrefix: "",
  dims: 2,
  contentHash: "test",
  chunks: [chunk("work-authorization", [1, 0]), chunk("skills", [0, 1])],
});

/** visa/citizen questions land on work-authorization; anything else scores below minScore. */
export const fakeEmbed = async (text: string) =>
  new Float32Array(/visa|citizen/i.test(text) ? [1, 0] : [-1, 0]);

/** Records every email instead of sending it. `ok` is what `send` returns. */
export function fakeMailer(ok = true) {
  const sent: { email: Email; kind: string }[] = [];
  const mailer: Mailer = {
    async send(email, kind) {
      sent.push({ email, kind });
      return ok;
    },
  };
  return { mailer, sent };
}

/** The answer bank's document embedder: always the same unit vector. */
export const fakeDocEmbed = async () => new Float32Array([1, 0]);
