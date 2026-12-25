import { describe, expect, it } from "vitest";
import { CHAT, type ProviderSpec } from "../src/chat/config";
import { buildChainLinks, configuredProviders } from "../src/llm/providers";

const ai = { run: () => {} } as unknown as Ai;
const [groq, , , openrouter] = CHAT.providers;
const byId = (id: string) => CHAT.providers.find((p) => p.id === id)!;
const on = (spec: ProviderSpec): ProviderSpec => ({ ...spec, enabled: true });
const NOW = "2026-12-19T12:00:00.000Z";

describe("providers", () => {
  it("keeps Workers AI last", () => {
    expect(CHAT.providers.at(-1)?.kind).toBe("workers-ai");
  });

  it("uses only enabled links that have their key, in config order", () => {
    const links = buildChainLinks({ AI: ai, GROQ_API_KEY: "k" } as never, new Map(), NOW, [
      on(groq),
      on(openrouter), // key missing: dropped
      CHAT.providers.at(-1)!,
    ]);
    expect(links.map((l) => l.provider.id)).toEqual(["groq", "workers-ai"]);
  });

  it("drops a disabled link even with its key set", () => {
    const links = buildChainLinks({ AI: ai, OPENROUTER_API_KEY: "k" } as never, new Map(), NOW, [
      { ...openrouter, enabled: false },
    ]);
    expect(links).toEqual([]);
  });

  it("marks a link spent from today's usage", () => {
    const usage = new Map([
      ["groq", { provider: "groq", requests: 0, tokens: groq.dailyTokens!, cooldown_until: null }],
    ]);
    const [link] = buildChainLinks({ AI: ai, GROQ_API_KEY: "k" } as never, usage, NOW, [groq]);
    expect(link.spent).toBe(true);
  });

  it("builds the paid links from their keys", () => {
    const links = buildChainLinks(
      { AI: ai, ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k" } as never,
      new Map(),
      NOW,
      [on(byId("anthropic")), on(byId("openai"))],
    );
    expect(links.map((l) => l.provider.model)).toEqual(["claude-haiku-5-5", "gpt-6-luna"]);
  });

  it("gives every paid link a daily request and token cap", () => {
    for (const spec of CHAT.providers.filter((p) => p.paid)) {
      expect(spec.dailyRequests).toBeGreaterThan(0);
      expect(spec.dailyTokens).toBeGreaterThan(0);
    }
  });

  it("ships with only Groq 120B and Workers AI enabled", () => {
    expect(
      configuredProviders({ AI: ai, GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k" } as never).map(
        (s) => s.id,
      ),
    ).toEqual(["groq", "workers-ai"]);
  });
});
