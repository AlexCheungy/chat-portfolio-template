import { describe, expect, it } from "vitest";
import { createAnthropicProvider } from "../src/llm/anthropic";
import type { LlmChunk } from "../src/llm/groq";
import { streamOf } from "./helpers";

const frame = (body: { type: string }) => `event: ${body.type}\ndata: ${JSON.stringify(body)}\n\n`;
const start = frame({ type: "message_start", message: { usage: { input_tokens: 100 } } } as never);
const delta = (d: object) => frame({ type: "content_block_delta", delta: d } as never);
const end = (stop_reason: string) =>
  frame({ type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 20 } } as never);

async function run(res: Response) {
  const requests: RequestInit[] = [];
  const llm = createAnthropicProvider({
    id: "anthropic",
    label: "Claude",
    url: "https://api.anthropic.com/v1/messages",
    apiKey: "k",
    model: "claude-haiku-5-5",
    extraBody: { output_config: { effort: "low" }, stream: false },
    fetch: async (_url, init) => {
      requests.push(init!);
      return res;
    },
  });
  const out: LlmChunk[] = [];
  const messages = [
    { role: "system" as const, content: "rules" },
    { role: "user" as const, content: "q" },
  ];
  for await (const chunk of llm.stream(messages, new AbortController().signal)) out.push(chunk);
  return { out, request: requests[0] };
}

describe("createAnthropicProvider", () => {
  it("yields text only, then input plus output tokens", async () => {
    const { out } = await run(
      new Response(
        streamOf(
          start,
          delta({ type: "thinking_delta", thinking: "hmm" }),
          delta({ type: "text_delta", text: "ANSWER 1\n" }),
          delta({ type: "text_delta", text: "Hi" }),
          end("end_turn"),
          frame({ type: "message_stop" }),
        ),
      ),
    );
    expect(out).toEqual([{ text: "ANSWER 1\n" }, { text: "Hi" }, { usageTokens: 120 }]);
  });

  it("sends the system prompt separately, no temperature, and keeps streaming on", async () => {
    const { request } = await run(new Response(streamOf(start)));
    const body = JSON.parse(request.body as string);
    expect(body).toMatchObject({
      system: "rules",
      messages: [{ role: "user", content: "q" }],
      stream: true,
      output_config: { effort: "low" },
    });
    expect(body).not.toHaveProperty("temperature");
    expect(request.headers).toMatchObject({ "x-api-key": "k" });
  });

  it("turns a safety refusal into a TRICK line, or an error once text is out", async () => {
    const { out } = await run(new Response(streamOf(start, end("refusal"))));
    expect(out).toEqual([{ text: "TRICK\n" }, { usageTokens: 120 }]);
    const late = streamOf(start, delta({ type: "text_delta", text: "Hi" }), end("refusal"));
    await expect(run(new Response(late))).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("fails before any chunk on a 429, an overload or an error frame", async () => {
    const limited = new Response("", { status: 429, headers: { "retry-after": "7" } });
    await expect(run(limited)).rejects.toMatchObject({ kind: "rate_limited", retryAfterSec: 7 });
    for (const res of [
      new Response("", { status: 529 }),
      new Response(
        streamOf(start, frame({ type: "error", error: { type: "overloaded_error" } } as never)),
      ),
    ]) {
      await expect(run(res)).rejects.toMatchObject({ kind: "unavailable" });
    }
  });
});
