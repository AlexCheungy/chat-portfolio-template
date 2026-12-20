// Workers AI provider: the last link of the chain (see ./fallback.ts).
import { CHAT } from "../chat/config";
import { readSseData } from "../lib/sse";
import { LlmError, type LlmProvider } from "./groq";

// Frames are `{response}` (older runtime) or OpenAI-style `choices[].delta.content`; accept both.
type AiChunk = {
  response?: string | null;
  choices?: { delta?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
};

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createWorkersAiProvider(options: {
  ai: Ai;
  model?: string;
  label?: string;
}): LlmProvider {
  const model = options.model ?? CHAT.fallback.model;
  // The generated Ai type wants literal model names; ours is a plain string.
  const run = options.ai.run.bind(options.ai) as unknown as (
    model: string,
    input: unknown,
  ) => Promise<unknown>;
  return {
    id: "workers-ai",
    label: options.label ?? `${model} via Workers AI`,
    model,
    async *stream(messages, signal) {
      let out: unknown;
      try {
        out = await run(model, {
          messages,
          stream: true,
          max_tokens: CHAT.fallback.maxOutputTokens,
          temperature: CHAT.llm.temperature,
        });
      } catch (err) {
        if (signal.aborted) throw err;
        // Never log `messages`: they hold the visitor's question and knowledge-base text.
        throw new LlmError("unavailable", `workers-ai: ${messageOf(err).slice(0, 80)}`);
      }
      if (!(out instanceof ReadableStream)) {
        throw new LlmError("unavailable", "workers-ai sent no stream");
      }
      const body = out as ReadableStream<Uint8Array>;
      // The binding takes no AbortSignal, so cancelling the stream is how Stop and the answer cap end it.
      signal.addEventListener("abort", () => void body.cancel().catch(() => {}), { once: true });
      try {
        for await (const data of readSseData(body)) {
          if (data === "[DONE]") return;
          let chunk: AiChunk;
          try {
            chunk = JSON.parse(data) as AiChunk;
          } catch {
            throw new LlmError("unavailable", "workers-ai sent malformed JSON");
          }
          const text = chunk.response ?? chunk.choices?.[0]?.delta?.content;
          if (text) yield { text };
          const u = chunk.usage;
          const total =
            u?.total_tokens ??
            (typeof u?.prompt_tokens === "number" && typeof u.completion_tokens === "number"
              ? u.prompt_tokens + u.completion_tokens
              : undefined);
          if (typeof total === "number") yield { usageTokens: total };
        }
      } catch (err) {
        if (signal.aborted || err instanceof LlmError) throw err;
        throw new LlmError("unavailable", `workers-ai: ${messageOf(err).slice(0, 80)}`);
      }
    },
  };
}
