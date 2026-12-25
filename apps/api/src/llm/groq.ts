// LLM provider adapter for any OpenAI-compatible /chat/completions API (Groq, OpenRouter, OpenAI).
// Claude is in ./anthropic.ts, Workers AI in ./workers-ai.ts; trying them in order is ./fallback.ts.
import { CHAT } from "../chat/config";
import { readSseData } from "../lib/sse";

export type LlmMessage = { role: "system" | "user" | "assistant"; content: string };
/** `servedBy` is yielded by the chain just before the answering link's first chunk. */
export type LlmChunk =
  { text: string } | { usageTokens: number } | { servedBy: { provider: string; model: string } };
export interface LlmProvider {
  readonly id: string; // CHAT.providers id; also the key in provider_usage_daily
  readonly label: string; // "GPT-OSS 120B via Groq"
  readonly model: string;
  stream(messages: LlmMessage[], signal: AbortSignal): AsyncGenerator<LlmChunk>;
}

export class LlmError extends Error {
  constructor(
    readonly kind: "rate_limited" | "unavailable",
    message: string,
    readonly retryAfterSec: number | null = null,
  ) {
    super(message);
  }
}

type GroqChunk = {
  choices?: { delta?: { content?: string | null } }[];
  usage?: { total_tokens?: number } | null;
  x_groq?: { usage?: { total_tokens?: number } };
  error?: GroqError;
};
type GroqError = { code?: unknown; type?: unknown };

// Logs get Groq's error code or type only: its messages and bodies can echo the visitor's text.
const errorCode = (error: GroqError | undefined) =>
  String(error?.code ?? error?.type ?? "unknown").slice(0, 40);
const bodyErrorCode = async (res: Response) =>
  errorCode(((await res.json().catch(() => null)) as { error?: GroqError } | null)?.error);

/** The response's stream, or the LlmError for its status. Shared with ./anthropic.ts. */
export async function streamBody(id: string, res: Response): Promise<ReadableStream<Uint8Array>> {
  if (res.status === 429) {
    const header = res.headers.get("retry-after");
    const seconds = header === null ? NaN : Number(header);
    throw new LlmError("rate_limited", `${id} 429`, Number.isFinite(seconds) ? seconds : null);
  }
  if (!res.ok || !res.body) {
    throw new LlmError("unavailable", `${id} ${res.status}: ${await bodyErrorCode(res)}`);
  }
  return res.body;
}

/** Model-specific request options; reasoning settings exist only on the gpt-oss models. */
const modelOptions = (model: string): Record<string, unknown> =>
  model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low", include_reasoning: false } : {};

export function createOpenAiProvider(options: {
  id: string;
  label: string;
  url: string;
  apiKey: string;
  model: string;
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}): LlmProvider {
  const { id, model } = options;
  // A bare `fetch` reference can throw "Illegal invocation" in Workers, so wrap it.
  const doFetch =
    options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return {
    id,
    label: options.label,
    model,
    async *stream(messages, signal) {
      let res: Response;
      try {
        res = await doFetch(options.url, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            // extraBody goes first so it can't override stream, messages or the token cap.
            ...(id.startsWith("groq") ? modelOptions(model) : {}),
            ...options.extraBody,
            model,
            messages,
            stream: true,
            stream_options: { include_usage: true },
            temperature: CHAT.llm.temperature,
            max_completion_tokens: CHAT.llm.maxOutputTokens,
          }),
          signal,
        });
      } catch (err) {
        if (signal.aborted) throw err;
        throw new LlmError(
          "unavailable",
          `${id} fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      for await (const data of readSseData(await streamBody(id, res))) {
        if (data === "[DONE]") return;
        let chunk: GroqChunk;
        try {
          chunk = JSON.parse(data) as GroqChunk;
        } catch {
          throw new LlmError("unavailable", `${id} sent malformed JSON`);
        }
        if (chunk.error) {
          throw new LlmError("unavailable", `${id} stream error: ${errorCode(chunk.error)}`);
        }
        // Only the visible answer; reasoning fields are ignored.
        const text = chunk.choices?.[0]?.delta?.content;
        if (text) yield { text };
        const total = chunk.usage?.total_tokens ?? chunk.x_groq?.usage?.total_tokens;
        if (typeof total === "number") yield { usageTokens: total };
      }
    },
  };
}

/** The Phase 4 entry point; the auditor, Prompt Guard's sibling calls and chat:eval still use it. */
export function createGroqProvider(options: {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
}): LlmProvider {
  const model = options.model ?? CHAT.llm.model;
  return createOpenAiProvider({
    id: "groq",
    label: `${model} via Groq`,
    url: CHAT.llm.url,
    apiKey: options.apiKey,
    model,
    fetch: options.fetch,
  });
}

/** Probability (0-1) that a question tries to override or extract the bot's instructions. */
export type TrickScorer = (question: string, signal: AbortSignal) => Promise<number>;

// Prompt Guard returns its score as the message text. Any failure (a 429 included) throws a plain
// Error, never LlmError: a missing score must not turn into `budget_exhausted`.
export function createPromptGuard(options: { apiKey: string; fetch?: typeof fetch }): TrickScorer {
  const doFetch =
    options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return async (question, signal) => {
    const res = await doFetch(CHAT.llm.url, {
      method: "POST",
      headers: { authorization: `Bearer ${options.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: CHAT.trickCheck.model,
        messages: [{ role: "user", content: question }],
      }),
      signal,
    });
    if (!res.ok) {
      throw new Error(`prompt guard ${res.status}: ${await bodyErrorCode(res)}`);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content;
    const score = content == null || content.trim() === "" ? NaN : Number(content);
    if (!Number.isFinite(score) || score < 0 || score > 1)
      throw new Error("prompt guard sent no score");
    return score;
  };
}
