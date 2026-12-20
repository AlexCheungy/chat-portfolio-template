import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ADMIN_ROOM, nudge } from "../src/live/room";
import { handleAdmin, type AdminDeps } from "../src/routes/admin";
import { handleChat, type ChatDeps } from "../src/routes/chat";
import { fakeDocEmbed, fakeEmbed, fakeLlm, fakeMailer, testIndex } from "./helpers";
import { knownVisitor, seedThread } from "./seed";

const ORIGIN = "https://example.com";
const { mailer } = fakeMailer();
const owner: AdminDeps = {
  identify: async () => ({ email: "owner@example.com" }),
  mailer,
  embed: fakeDocEmbed,
};
const nobody: AdminDeps = { identify: async () => null, mailer, embed: fakeDocEmbed };
const upgrade = { upgrade: "websocket", origin: ORIGIN };

const visitorLive = (id: string, headers: Record<string, string> = {}, method = "GET") =>
  exports.default.fetch(`${ORIGIN}/api/thread/live?id=${id}`, { method, headers });
const adminLive = (deps: AdminDeps, headers: Record<string, string> = upgrade) =>
  handleAdmin(new Request(`${ORIGIN}/api/admin/live`, { headers }), env, deps);

/** Accepts the client end and resolves with its next message. */
function open(res: Response) {
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const next = () =>
    new Promise<string>((resolve) =>
      ws.addEventListener("message", (e) => resolve(e.data as string), { once: true }),
    );
  const close = () =>
    new Promise<void>((resolve) => {
      ws.addEventListener("close", () => resolve(), { once: true });
      ws.close(1000);
    });
  return { ws, next, close };
}

const CHANGED = JSON.stringify({ type: "changed" });

describe("GET /api/thread/live", () => {
  it("checks the upgrade, the Origin, the id and ownership like /api/thread", async () => {
    const { id, visitor } = await seedThread({ messages: [{ sender: "visitor", text: "hi" }] });
    const stranger = await knownVisitor();
    const mine = { ...upgrade, cookie: visitor.cookie };
    expect((await visitorLive(id, { cookie: visitor.cookie })).status).toBe(426);
    expect((await visitorLive(id, { ...mine, origin: "https://evil.example" })).status).toBe(403);
    expect((await visitorLive(id, { upgrade: "websocket", cookie: visitor.cookie })).status).toBe(
      403,
    );
    expect((await visitorLive(id, upgrade)).status).toBe(404);
    expect((await visitorLive(id, { ...upgrade, cookie: stranger.cookie })).status).toBe(404);
    expect((await visitorLive(crypto.randomUUID(), mine)).status).toBe(404);
    expect((await visitorLive("x", mine)).status).toBe(400);
    expect((await visitorLive(id, { cookie: visitor.cookie }, "POST")).status).toBe(405);
  });

  it("answers ping with pong and tells the visitor when the owner replies", async () => {
    const { id, visitor } = await seedThread({
      messages: [{ sender: "visitor", text: "Salary?" }],
    });
    const socket = open(await visitorLive(id, { ...upgrade, cookie: visitor.cookie }));
    const pong = socket.next();
    socket.ws.send("ping");
    expect(await pong).toBe("pong");

    const changed = socket.next();
    const res = await handleAdmin(
      new Request(`${ORIGIN}/api/admin/conversations/${id}/reply`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ text: "Let's talk." }),
      }),
      env,
      owner,
    );
    expect(res.status).toBe(200);
    expect(await changed).toBe(CHANGED);
    await socket.close();
  });
});

describe("GET /api/admin/live", () => {
  it("is forbidden to anyone but the admin", async () => {
    expect((await adminLive(nobody)).status).toBe(403);
    expect((await adminLive(owner, { upgrade: "websocket" })).status).toBe(403);
    expect((await adminLive(owner, { origin: ORIGIN })).status).toBe(426);
  });

  it("tells the inbox when a chat turn is saved", async () => {
    const socket = open(await adminLive(owner));
    const changed = socket.next();
    const v = await knownVisitor();
    const deps: ChatDeps = {
      name: "Pat",
      index: testIndex,
      embedQuery: fakeEmbed,
      chain: async () => fakeLlm().llm,
      verifyTurnstile: async () => true,
      mailer,
    };
    const ctx = createExecutionContext();
    const res = await handleChat(
      new Request(`${ORIGIN}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: v.cookie },
        body: JSON.stringify({ question: "What salary is Pat expecting?", threadId: null }),
      }),
      env,
      ctx,
      deps,
    );
    await res.text();
    await waitOnExecutionContext(ctx);
    expect(await changed).toBe(CHANGED);
    await socket.close();
  });
});

describe("nudge", () => {
  it("resolves for a room with nobody in it", async () => {
    await expect(nudge(env, `conv:${crypto.randomUUID()}`)).resolves.toBeUndefined();
    expect(await env.LIVE.getByName(ADMIN_ROOM + "-empty").nudge()).toBe(0);
  });
});
