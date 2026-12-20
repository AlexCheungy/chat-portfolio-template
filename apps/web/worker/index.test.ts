import { describe, expect, it, vi } from "vitest";
import worker from "./index.ts";

function makeEnv() {
  return {
    API: { fetch: vi.fn(async (_req: Request) => new Response("api")) },
    ASSETS: { fetch: vi.fn(async (_req: Request) => new Response("asset")) },
  };
}

async function call(url: string, env: ReturnType<typeof makeEnv>) {
  const request = new Request(url);
  const res = await worker.fetch(request as never, env as never);
  return { request, res };
}

describe("front-end Worker routing", () => {
  it("forwards /api/* to the API binding with the same Request object", async () => {
    const env = makeEnv();
    const { request, res } = await call("https://example.com/api/health", env);
    expect(await res.text()).toBe("api");
    expect(env.API.fetch).toHaveBeenCalledTimes(1);
    expect(env.API.fetch.mock.calls[0][0]).toBe(request);
    expect(env.ASSETS.fetch).not.toHaveBeenCalled();
  });

  it.each(["https://example.com/", "https://example.com/about"])(
    "serves %s from assets",
    async (url) => {
      const env = makeEnv();
      const { res } = await call(url, env);
      expect(await res.text()).toBe("asset");
      expect(env.ASSETS.fetch).toHaveBeenCalledTimes(1);
      expect(env.API.fetch).not.toHaveBeenCalled();
    },
  );

  it("serves /apiary from assets because the API prefix is /api/", async () => {
    const env = makeEnv();
    const { res } = await call("https://example.com/apiary", env);
    expect(await res.text()).toBe("asset");
    expect(env.API.fetch).not.toHaveBeenCalled();
  });
});
