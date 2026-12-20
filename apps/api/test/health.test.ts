import { env as realEnv, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { handleHealth } from "../src/routes/health";

describe("GET /api/health (integration, real local D1)", () => {
  it("returns 200 with the schema version read from D1", async () => {
    const res = await exports.default.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, schemaVersion: "10" });
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 405 method_not_allowed with an Allow header for POST", async () => {
    const res = await exports.default.fetch("https://example.com/api/health", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
    expect(await res.json()).toEqual({ error: "method_not_allowed" });
  });

  it("returns 404 not_found for unknown paths", async () => {
    const res = await exports.default.fetch("https://example.com/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });
});

describe("handleHealth (unit, fake env)", () => {
  it("returns 503 db_unavailable when D1 throws, without leaking the message", async () => {
    const env = {
      DB: {
        prepare: () => {
          throw new Error("boom");
        },
      },
    } as unknown as Env;
    const res = await handleHealth(new Request("https://example.com/api/health"), env);
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: false, error: "db_unavailable" });
    expect(text).not.toContain("boom");
  });

  it("enforces the per-IP limiter under its own key", async () => {
    const limiter = { limit: vi.fn(async () => ({ success: false })) };
    const testEnv = new Proxy(realEnv, {
      get: (target, key) => (key === "IP_LIMITER" ? limiter : Reflect.get(target, key)),
    });
    const req = new Request("https://example.com/api/health", {
      headers: { "cf-connecting-ip": "203.0.113.9" },
    });
    expect((await handleHealth(req, testEnv)).status).toBe(429);
    expect(limiter.limit).toHaveBeenCalledWith({ key: "health:203.0.113.9" });
  });
});
