import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyTurnstile } from "../src/lib/turnstile";

const REAL_SECRET = "0x4AAAAAAA-not-a-real-secret";
const PASS_SECRET = "1x0000000000000000000000000000000AA";

const siteverify = (reply: unknown) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(reply));

describe("verifyTurnstile", () => {
  afterEach(() => vi.restoreAllMocks());

  it("passes a success for the site's own hostname", async () => {
    siteverify({ success: true, hostname: "example.com" });
    expect(await verifyTurnstile(REAL_SECRET, "t", null, "example.com")).toBe(true);
  });

  it("rejects a token solved on another hostname", async () => {
    siteverify({ success: true, hostname: "evil.example" });
    expect(await verifyTurnstile(REAL_SECRET, "t", null, "example.com")).toBe(false);
    siteverify({ success: true });
    expect(await verifyTurnstile(REAL_SECRET, "t", null, "example.com")).toBe(false);
  });

  it("skips the hostname check only for Cloudflare's test secrets", async () => {
    siteverify({ success: true, hostname: "example.com" });
    expect(await verifyTurnstile(PASS_SECRET, "t", null, "example.com")).toBe(true);
  });

  it("fails closed on a rejection, a bad reply or a network error", async () => {
    siteverify({ success: false, "error-codes": ["invalid-input-response"] });
    expect(await verifyTurnstile(REAL_SECRET, "t", null, "example.com")).toBe(false);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not json"));
    expect(await verifyTurnstile(REAL_SECRET, "t", null, "example.com")).toBe(false);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    expect(await verifyTurnstile(REAL_SECRET, "t", null, "example.com")).toBe(false);
  });
});
