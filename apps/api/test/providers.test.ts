import { describe, expect, it } from "vitest";
import { CHAT, type ProviderSpec } from "../src/chat/config";
import { buildChainLinks, configuredProviders } from "../src/llm/providers";

const ai = { run: () => {} } as unknown as Ai;
const [groq, , , openrouter] = CHAT.providers;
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

  it("ships with only Groq 120B and Workers AI enabled", () => {
    expect(
      configuredProviders({ AI: ai, GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k" } as never).map(
        (s) => s.id,
      ),
    ).toEqual(["groq", "workers-ai"]);
  });
});
