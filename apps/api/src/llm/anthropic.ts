// Claude provider: Anthropic's Messages API, streamed. Hand-written like the other adapters, so the
// chain owns retries and failover instead of an SDK.
import { CHAT } from "../chat/config";
import { readSseData } from "../lib/sse";
import { LlmError, streamBody, type LlmProvider } from "./groq";

type Event = {
  type?: string;
  message?: { usage?: { input_tokens?: number } };
  delta?: { type?: string; text?: string; stop_reason?: string | null };
  usage?: { output_tokens?: number };
  error?: { type?: unknown };
};

export function createAnthropicProvider(options: {
  id: string;
  label: string;
  url: string;
  apiKey: string;
  model: string;
  extraBody?: Record<string, unknown>;
  fetch?: typeof fetch;
}): LlmProvider {
  const { id, model } = options;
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
            "x-api-key": options.apiKey,
            "anthropic-version": "2026-10-21",
            "content-type": "application/json",
          },
          // No temperature: current Claude models reject it.
          body: JSON.stringify({
            ...options.extraBody,
            model,
            // The system prompt is its own field here, not a message.
            system: messages
              .filter((m) => m.role === "system")
              .map((m) => m.content)
              .join("\n\n"),
            messages: messages.filter((m) => m.role !== "system"),
            stream: true,
            // Doubled: hidden thinking counts, and Claude's tokenizer uses ~30% more tokens.
            max_tokens: CHAT.llm.maxOutputTokens * 2,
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
      let inputTokens = 0;
      let started = false;
      for await (const data of readSseData(await streamBody(id, res))) {
        let event: Event;
        try {
          event = JSON.parse(data) as Event;
        } catch {
          throw new LlmError("unavailable", `${id} sent malformed JSON`);
        }
        if (event.type === "error") {
          throw new LlmError(
            "unavailable",
            `${id} stream error: ${String(event.error?.type ?? "unknown").slice(0, 40)}`,
          );
        }
        // Held back until the end: the chain can only fail over before the first chunk.
        if (event.type === "message_start") inputTokens = event.message?.usage?.input_tokens ?? 0;
        // Thinking deltas have other types and are ignored.
        if (event.delta?.type === "text_delta" && event.delta.text) {
          started = true;
          yield { text: event.delta.text };
        }
        if (event.type === "message_delta") {
          // Anthropic's safety filter blocked it (HTTP 200). That's an attack, not an outage: answer with
          // our TRICK control line, so the owner sees it and no weaker model gets the same prompt.
          if (event.delta?.stop_reason === "refusal") {
            if (started) throw new LlmError("unavailable", `${id} refused mid-answer`);
            yield { text: "TRICK\n" };
          }
          const output = event.usage?.output_tokens;
          if (typeof output === "number") yield { usageTokens: inputTokens + output };
        }
      }
    },
  };
}
