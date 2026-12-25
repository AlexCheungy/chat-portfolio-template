import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { CHAT } from "../src/chat/config";
import type { AdminProvidersResponse, ProviderChoice } from "../src/contract";
import { applyChoices, loadProviderSpecs, parseChoices } from "../src/llm/settings";
import { handleAdmin, type AdminDeps } from "../src/routes/admin";
import { fakeDocEmbed, fakeMailer } from "./helpers";

const ORIGIN = "https://site.example";
const deps: AdminDeps = {
  identify: async () => ({ email: "owner@example.com" }),
  mailer: fakeMailer().mailer,
  embed: fakeDocEmbed,
};
// Without the paid key, whatever the developer has in .dev.vars.
const keyless = { ...env, ANTHROPIC_API_KEY: undefined };
const call = (init?: RequestInit, as = deps) =>
  handleAdmin(new Request(`${ORIGIN}/api/admin/providers`, init), keyless, as);
const put = (providers: unknown, headers: Record<string, string> = { origin: ORIGIN }, as = deps) =>
  call(
    {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ providers }),
    },
    as,
  );
const defaults = (): ProviderChoice[] => CHAT.providers.map(({ id, enabled }) => ({ id, enabled }));

afterEach(async () => {
  await env.DB.prepare("DELETE FROM meta WHERE key = 'provider_order'").run();
});

describe("applyChoices", () => {
  it("uses the saved order, drops removed links and appends new ones as configured", () => {
    const specs = applyChoices([
      { id: "workers-ai", enabled: false },
      { id: "gone", enabled: true },
      { id: "anthropic", enabled: true },
    ]);
    expect(specs.slice(0, 2).map((s) => [s.id, s.enabled])).toEqual([
      ["workers-ai", false],
      ["anthropic", true],
    ]);
    expect(specs).toHaveLength(CHAT.providers.length);
    expect(specs.find((s) => s.id === "groq")?.enabled).toBe(true);
  });
});

describe("parseChoices", () => {
  it("rejects missing, repeated, unknown or malformed entries", () => {
    const all = defaults();
    expect(parseChoices(all)).toEqual(all);
    for (const bad of [
      undefined,
      all.slice(1),
      [all[0], ...all.slice(0, -1)],
      [{ id: "nope", enabled: true }, ...all.slice(1)],
      [{ id: all[0].id, enabled: "yes" }, ...all.slice(1)],
      [null, ...all.slice(1)],
    ]) {
      expect(parseChoices(bad)).toBeNull();
    }
  });
});

describe("/api/admin/providers (real local D1)", () => {
  it("lists every provider in config order until something is saved", async () => {
    const { providers } = (await (await call()).json()) as AdminProvidersResponse;
    expect(providers.map(({ id, enabled }) => ({ id, enabled }))).toEqual(defaults());
    expect(providers.find((p) => p.id === "anthropic")).toMatchObject({
      paid: true,
      missingKey: "ANTHROPIC_API_KEY",
    });
  });

  it("saves the order and switches the chain reads", async () => {
    const next = defaults().reverse(); // Workers AI first
    const res = await put(next);
    expect(res.status).toBe(200);
    const { providers } = (await res.json()) as AdminProvidersResponse;
    expect(providers.map((p) => p.id)).toEqual(next.map((c) => c.id));
    expect((await loadProviderSpecs(env.DB))[0].id).toBe("workers-ai");
  });

  it("refuses a save that leaves nothing able to answer", async () => {
    // On, but its key is not set.
    const res = await put(defaults().map((c) => ({ ...c, enabled: c.id === "anthropic" })));
    expect(res.status).toBe(400);
    expect((await loadProviderSpecs(env.DB))[0].id).toBe(CHAT.providers[0].id);
  });

  it("needs the owner, a same-origin request and GET or PUT", async () => {
    const nobody: AdminDeps = { ...deps, identify: async () => null };
    expect((await put(defaults(), { origin: ORIGIN }, nobody)).status).toBe(403);
    expect((await put(defaults(), { origin: "https://evil.example" })).status).toBe(403);
    expect((await call({ method: "DELETE" })).status).toBe(405);
  });
});
