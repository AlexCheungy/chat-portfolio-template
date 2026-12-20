import { describe, expect, it } from "vitest";
import { readSseData, sseFrame } from "../src/lib/sse";
import { streamOf } from "./helpers";

async function collect(body: ReadableStream<Uint8Array>) {
  const out: string[] = [];
  for await (const data of readSseData(body)) out.push(data);
  return out;
}

describe("readSseData", () => {
  it("joins a frame split across chunks", async () => {
    expect(await collect(streamOf('data: {"a"', ":1}\n\n"))).toEqual(['{"a":1}']);
  });

  it("handles CRLF, comment lines and a last frame without a blank line", async () => {
    const body = streamOf(": ping\r\n\r\ndata: one\r\n\r\n", "data: two\n\ndata: three");
    expect(await collect(body)).toEqual(["one", "two", "three"]);
  });
});

describe("sseFrame", () => {
  it("encodes one data frame", () => {
    const text = new TextDecoder().decode(sseFrame({ type: "token", text: "hi" }));
    expect(text).toBe('data: {"type":"token","text":"hi"}\n\n');
  });
});
