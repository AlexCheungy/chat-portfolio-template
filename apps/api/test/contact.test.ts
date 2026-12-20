import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { handleContact, type ContactDeps } from "../src/routes/contact";
import { fakeMailer } from "./helpers";

const ORIGIN = "https://example.com";
const good = {
  name: "Sam",
  email: "sam@example.com",
  message: "Hello Pat.",
  turnstileToken: "ok",
  website: "",
};

function setup(mailerOk = true) {
  const { mailer, sent } = fakeMailer(mailerOk);
  const deps: ContactDeps = { verifyTurnstile: async (token) => token === "ok", mailer };
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    handleContact(
      new Request(`${ORIGIN}/api/contact`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
        body: JSON.stringify(body),
      }),
      env,
      deps,
    );
  return { send, sent };
}

describe("POST /api/contact", () => {
  it("emails the owner with reply_to set to the sender", async () => {
    const { send, sent } = setup();
    const res = await send(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].kind).toBe("contact");
    expect(sent[0].email).toMatchObject({
      to: "owner@example.com",
      replyTo: "sam@example.com",
      subject: "Contact form message",
    });
    expect(sent[0].email.text).toContain("Sam <sam@example.com>");
    expect(sent[0].email.text).toContain("Hello Pat.");
  });

  it("pretends success for a filled honeypot without sending", async () => {
    const { send, sent } = setup();
    const res = await send({ ...good, website: "http://spam.example" });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(0);
  });

  it("maps failures to error codes and sends nothing", async () => {
    const { send, sent } = setup();
    const cases: [unknown, number, string][] = [
      [{ ...good, turnstileToken: "bad" }, 403, "verification_failed"],
      [{ ...good, turnstileToken: undefined }, 400, "bad_request"],
      [{ ...good, message: "x".repeat(2001) }, 413, "too_long"],
      [{ ...good, message: "   " }, 400, "bad_request"],
      [{ ...good, email: "not-an-email" }, 400, "bad_request"],
      [{ ...good, name: "n".repeat(101) }, 400, "bad_request"],
      [{ ...good, name: 7 }, 400, "bad_request"],
    ];
    for (const [body, status, error] of cases) {
      const res = await send(body);
      expect([res.status, await res.json()]).toEqual([status, { error }]);
    }
    expect((await send(good, { origin: "https://evil.example" })).status).toBe(403);
    expect(sent).toHaveLength(0);
    expect((await send({ ...good, message: "x".repeat(2000), name: undefined })).status).toBe(200);
  });

  it("returns 503 when the email can't be sent", async () => {
    const { send } = setup(false);
    const res = await send(good);
    expect([res.status, await res.json()]).toEqual([503, { error: "unavailable" }]);
  });
});
