import { describe, expect, it } from "vitest";
import { LlmError, type LlmChunk } from "../src/llm/groq";
import { createWorkersAiProvider } from "../src/llm/workers-ai";
import { streamOf } from "./helpers";

const frame = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const signal = () => new AbortController().signal;

function providerWith(run: (model: string, input: unknown) => Promise<unknown>) {
  return createWorkersAiProvider({ ai: { run } as unknown as Ai });
}
async function collect(it: AsyncGenerator<LlmChunk>) {
  const out: LlmChunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

describe("Workers AI provider", () => {
  it("parses response frames and the usage frame, and asks for a capped stream", async () => {
    let seen: Record<string, unknown> = {};
    const p = providerWith(async (_m, input) => {
      seen = input as Record<string, unknown>;
      return streamOf(
        frame({ response: "Hel" }),
        frame({ response: "lo" }),
        frame({ response: "", usage: { total_tokens: 42 } }),
        "data: [DONE]\n\n",
      );
    });
    const chunks = await collect(p.stream([{ role: "user", content: "hi" }], signal()));
    expect(chunks).toEqual([{ text: "Hel" }, { text: "lo" }, { usageTokens: 42 }]);
    expect(seen).toMatchObject({ stream: true, max_tokens: 500 });
  });

  it("parses OpenAI-style frames and sums prompt and completion tokens", async () => {
    const p = providerWith(async () =>
      streamOf(
        frame({ choices: [{ delta: { content: "Yes" } }] }),
        frame({ usage: { prompt_tokens: 30, completion_tokens: 12 } }),
        "data: [DONE]\n\n",
      ),
    );
    expect(await collect(p.stream([], signal()))).toEqual([{ text: "Yes" }, { usageTokens: 42 }]);
  });

  it("maps a thrown run to LlmError unavailable with a short message", async () => {
    const p = providerWith(async () => {
      throw new Error("x".repeat(500));
    });
    const err = await collect(p.stream([], signal())).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err).toMatchObject({ kind: "unavailable" });
    expect(err.message.length).toBeLessThan(100);
  });

  it("maps malformed JSON to LlmError unavailable", async () => {
    const p = providerWith(async () => streamOf("data: {nope\n\n"));
    await expect(collect(p.stream([], signal()))).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("rejects a non-stream result", async () => {
    const p = providerWith(async () => ({ response: "not a stream" }));
    await expect(collect(p.stream([], signal()))).rejects.toMatchObject({ kind: "unavailable" });
  });
});
