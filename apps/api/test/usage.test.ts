import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { CHAT, type ProviderSpec } from "../src/chat/config";
import { answeredByLabel, coolDown, isSpent, loadUsageToday, usageUpsert } from "../src/llm/usage";

const spec: ProviderSpec = {
  ...CHAT.providers[0],
  dailyRequests: 10,
  dailyTokens: 1000,
};
const row = (over: Partial<Parameters<typeof isSpent>[1] & object> = {}) => ({
  provider: "groq",
  requests: 0,
  tokens: 0,
  cooldown_until: null,
  ...over,
});
const NOW = "2026-12-19T12:00:00.000Z";

describe("isSpent", () => {
  it("is false with no row", () => expect(isSpent(spec, undefined, NOW)).toBe(false));
  it("is true at the request limit", () =>
    expect(isSpent(spec, row({ requests: 10 }), NOW)).toBe(true));
  it("is true at the token limit", () =>
    expect(isSpent(spec, row({ tokens: 1000 }), NOW)).toBe(true));
  it("is true while cooling down", () =>
    expect(isSpent(spec, row({ cooldown_until: "2026-12-19T12:00:30.000Z" }), NOW)).toBe(true));
  it("is false once the cooldown has passed", () =>
    expect(isSpent(spec, row({ cooldown_until: "2026-12-19T11:59:00.000Z" }), NOW)).toBe(false));
  it("ignores null limits", () =>
    expect(
      isSpent(
        { ...spec, dailyRequests: null, dailyTokens: null },
        row({ requests: 1e6, tokens: 1e9 }),
        NOW,
      ),
    ).toBe(false));
});

describe("provider_usage_daily (real local D1)", () => {
  it("adds up requests and tokens across upserts in one batch", async () => {
    const day = "2031-01-01";
    await env.DB.batch([
      usageUpsert(env.DB, "t-batch", day, 100),
      usageUpsert(env.DB, "t-batch", day, 50),
    ]);
    const usage = await loadUsageToday(env.DB, day);
    expect(usage.get("t-batch")).toMatchObject({ requests: 2, tokens: 150, cooldown_until: null });
  });

  it("stores a cooldown without losing counts", async () => {
    const day = "2031-01-02";
    await usageUpsert(env.DB, "t-cool", day, 10).run();
    await coolDown(env.DB, "t-cool", day, "2031-01-02T00:01:00.000Z");
    expect((await loadUsageToday(env.DB, day)).get("t-cool")).toMatchObject({
      requests: 1,
      cooldown_until: "2031-01-02T00:01:00.000Z",
    });
  });

  it("never throws when the write fails", async () => {
    const broken = {
      prepare: () => {
        throw new Error("db down");
      },
    } as unknown as D1Database;
    await expect(coolDown(broken, "x", "2031-01-03", "z")).resolves.toBeUndefined();
  });
});

describe("answeredByLabel", () => {
  it("labels a known provider and model", () =>
    expect(answeredByLabel("groq", "openai/gpt-oss-120b")).toBe("GPT-OSS 120B via Groq"));
  it("falls back to the raw model when it changed", () =>
    expect(answeredByLabel("groq", "x")).toBe("x via Groq"));
  it("falls back to raw ids for a provider no longer in config", () =>
    expect(answeredByLabel("foo", "x")).toBe("x via foo"));
  it("is null without a provider", () => expect(answeredByLabel(null, null)).toBeNull());
});
