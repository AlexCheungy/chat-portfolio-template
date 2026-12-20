import { describe, expect, it, vi } from "vitest";
import type { ChatEvent, ChatRequest, ThreadResponse } from "../contract";
import { createApiClient, readEvents } from "./api-client";

function streamOf(...pieces: string[]): ReadableStream<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(encoder.encode(piece));
      controller.close();
    },
  });
}

const frame = (event: ChatEvent) => `data: ${JSON.stringify(event)}\n\n`;

async function collect<T>(it: AsyncIterable<T>) {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

const ask = (res: Response, body: ChatRequest = { question: "q", threadId: null }) => {
  const doFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => res);
  return { doFetch, events: collect(createApiClient(doFetch).ask(body, new AbortController().signal)) };
};

describe("readEvents", () => {
  it("reads frames split across chunks, in order", async () => {
    const whole = frame({ type: "thread", threadId: "t" }) + frame({ type: "token", text: "hi" });
    const events = await collect(readEvents(streamOf(whole.slice(0, 10), whole.slice(10, 50), whole.slice(50))));
    expect(events).toEqual([
      { type: "thread", threadId: "t" },
      { type: "token", text: "hi" },
    ]);
  });
});

describe("createApiClient", () => {
  it("turns a JSON error response into one error event", async () => {
    const res = new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 });
    expect(await ask(res).events).toEqual([{ type: "error", error: "rate_limited" }]);
  });

  it("turns an HTML 500 into error unavailable", async () => {
    expect(await ask(new Response("<html>oops</html>", { status: 500 })).events).toEqual([
      { type: "error", error: "unavailable" },
    ]);
  });

  it("adds error unavailable when the stream ends without done", async () => {
    const res = new Response(streamOf(frame({ type: "thread", threadId: "t" }), frame({ type: "token", text: "a" })));
    expect((await ask(res).events).at(-1)).toEqual({ type: "error", error: "unavailable" });
  });

  it("passes a finished stream through as is", async () => {
    const res = new Response(streamOf(frame({ type: "thread", threadId: "t" }), frame({ type: "done", messageId: "m", answeredBy: null })));
    expect((await ask(res).events).map((e) => e.type)).toEqual(["thread", "done"]);
  });

  it("posts JSON with the Turnstile token", async () => {
    const res = new Response(streamOf(frame({ type: "done", messageId: "m", answeredBy: null })));
    const { doFetch, events } = ask(res, { question: "q", threadId: null, turnstileToken: "tok" });
    await events;
    const [url, init] = doFetch.mock.calls[0];
    expect(url).toBe("/api/chat");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ question: "q", threadId: null, turnstileToken: "tok" });
  });
});

describe("createApiClient.thread", () => {
  const thread = (res: Response) => {
    const doFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => res);
    return { doFetch, result: createApiClient(doFetch).thread("t 1", new AbortController().signal) };
  };

  it("returns the thread on 200 and encodes the id", async () => {
    const body: ThreadResponse = { threadId: "t 1", humanMode: false, messages: [], notify: false };
    const { doFetch, result } = thread(new Response(JSON.stringify(body)));
    expect(await result).toEqual(body);
    expect(doFetch.mock.calls[0][0]).toBe("/api/thread?id=t%201");
  });

  it("returns null on 404", async () => {
    expect(await thread(new Response("{}", { status: 404 })).result).toBeNull();
  });

  it("throws on other errors", async () => {
    await expect(thread(new Response("", { status: 500 })).result).rejects.toThrow();
  });
});

describe("createApiClient.reopen", () => {
  const reopen = (res: Response) => {
    const doFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => res);
    return { doFetch, result: createApiClient(doFetch).reopen("tok", new AbortController().signal) };
  };

  it("posts the token and returns the thread id on 200", async () => {
    const { doFetch, result } = reopen(new Response(JSON.stringify({ threadId: "t1" })));
    expect(await result).toBe("t1");
    const [url, init] = doFetch.mock.calls[0];
    expect(url).toBe("/api/reopen");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ token: "tok" });
  });

  it("returns null when the link is invalid or expired (404)", async () => {
    expect(await reopen(new Response("{}", { status: 404 })).result).toBeNull();
  });

  it("throws on other errors", async () => {
    await expect(reopen(new Response("", { status: 500 })).result).rejects.toThrow();
  });
});
