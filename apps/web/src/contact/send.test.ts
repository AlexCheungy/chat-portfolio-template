import { describe, expect, it, vi } from "vitest";
import { sendContact } from "./send";

const req = { email: "a@b.co", message: "Hi", turnstileToken: "t", website: "" };
const answer = (res: Response | Error) =>
  sendContact(
    req,
    vi.fn(async () => {
      if (res instanceof Error) throw res;
      return res;
    }),
  );

describe("sendContact", () => {
  it("posts the form as JSON and returns sent on 200", async () => {
    const doFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{"ok":true}'));
    expect(await sendContact(req, doFetch)).toBe("sent");
    const [url, init] = doFetch.mock.calls[0];
    expect(url).toBe("/api/contact");
    expect(JSON.parse(init?.body as string)).toEqual(req);
  });

  it("maps JSON error codes", async () => {
    expect(await answer(new Response('{"error":"rate_limited"}', { status: 429 }))).toBe("rate_limited");
    expect(await answer(new Response('{"error":"verification_failed"}', { status: 403 }))).toBe("verification_failed");
  });

  it("treats unknown codes, non-JSON errors and network failures as unavailable", async () => {
    expect(await answer(new Response('{"error":"weird"}', { status: 400 }))).toBe("unavailable");
    expect(await answer(new Response("<html>", { status: 500 }))).toBe("unavailable");
    expect(await answer(new Error("offline"))).toBe("unavailable");
  });
});
