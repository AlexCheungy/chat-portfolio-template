import type { ChatErrorCode, ChatEvent, ReopenRequest, ReopenResponse, ThreadResponse } from "../contract";
import type { ChatClient } from "./client";

const CODES: ChatErrorCode[] = ["rate_limited", "unavailable", "too_long", "bad_request", "verification_failed"];

// Errors before the stream starts are JSON { error }; anything unexpected counts as unavailable.
async function errorCode(res: Response): Promise<ChatErrorCode> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return CODES.find((code) => code === body?.error) ?? "unavailable";
}

/** Reads `data: <json>\n\n` frames; exported for tests. */
export async function* readEvents(body: ReadableStream<BufferSource>): AsyncGenerator<ChatEvent> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    for (let cut = buffer.indexOf("\n\n"); cut !== -1; cut = buffer.indexOf("\n\n")) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      if (frame.startsWith("data: ")) yield JSON.parse(frame.slice(6)) as ChatEvent;
    }
  }
}

export function createApiClient(doFetch: typeof fetch = (input, init) => fetch(input, init)): ChatClient {
  return {
    async *ask(req, signal) {
      const res = await doFetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(req),
        signal,
      });
      if (!res.ok || !res.body) {
        yield { type: "error", error: await errorCode(res) };
        return;
      }
      let ended = false;
      for await (const event of readEvents(res.body)) {
        if (event.type === "done" || event.type === "error") ended = true;
        yield event;
      }
      if (!ended && !signal.aborted) yield { type: "error", error: "unavailable" }; // the stream broke off
    },
    async thread(threadId, signal) {
      const res = await doFetch(`/api/thread?id=${encodeURIComponent(threadId)}`, { signal });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`thread failed: ${res.status}`);
      return (await res.json()) as ThreadResponse;
    },
    async notify(threadId, email, signal) {
      const res = await doFetch("/api/notify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId, email }),
        signal,
      });
      if (!res.ok) throw new Error(`notify failed: ${res.status}`);
    },
    async reopen(token, signal) {
      const res = await doFetch("/api/reopen", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token } satisfies ReopenRequest),
        signal,
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`reopen failed: ${res.status}`);
      return ((await res.json()) as ReopenResponse).threadId;
    },
  };
}
