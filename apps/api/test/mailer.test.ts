import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { NOTIFY } from "../src/notify/config";
import { createMailer } from "../src/notify/mailer";

const email = { to: "v@example.com", subject: "S", text: "T" };
const today = () => new Date().toISOString().slice(0, 10);
const withKey = { ...env, RESEND_API_KEY: "test-key" } as Env;

/** Runs `fn` with today's email count set to `emails`, then restores it. */
async function withEmailsToday(emails: number, fn: () => Promise<void>) {
  const day = today();
  const saved = await env.DB.prepare("SELECT emails FROM usage_daily WHERE day = ?")
    .bind(day)
    .first<{ emails: number }>();
  await env.DB.prepare(
    "INSERT INTO usage_daily (day, emails) VALUES (?1, ?2) ON CONFLICT(day) DO UPDATE SET emails = ?2",
  )
    .bind(day, emails)
    .run();
  try {
    await fn();
  } finally {
    await env.DB.prepare("UPDATE usage_daily SET emails = ? WHERE day = ?")
      .bind(saved?.emails ?? 0, day)
      .run();
  }
}

describe("mailer", () => {
  it("sends nothing without a key", async () => {
    const doFetch = vi.fn<typeof fetch>();
    expect(await createMailer(env, doFetch).send(email, "test")).toBe(false);
    expect(doFetch).not.toHaveBeenCalled();
  });

  it("posts one plain-text email to Resend, with reply_to only when given", async () =>
    withEmailsToday(0, async () => {
      const doFetch = vi.fn<typeof fetch>(async () => new Response('{"id":"x"}', { status: 200 }));
      const mailer = createMailer(withKey, doFetch);
      expect(await mailer.send(email, "test")).toBe(true);
      expect(await mailer.send({ ...email, replyTo: "r@example.com" }, "test")).toBe(true);
      expect(doFetch).toHaveBeenCalledTimes(2);
      const [url, init] = doFetch.mock.calls[0];
      expect(url).toBe(NOTIFY.resendUrl);
      expect(init?.method).toBe("POST");
      expect(init?.headers).toEqual({
        authorization: "Bearer test-key",
        "content-type": "application/json",
      });
      expect(JSON.parse(init?.body as string)).toEqual({
        from: env.EMAIL_FROM,
        to: ["v@example.com"],
        subject: "S",
        text: "T",
      });
      expect(JSON.parse(doFetch.mock.calls[1][1]?.body as string).reply_to).toBe("r@example.com");
    }));

  it("stops at the daily cap without calling Resend", async () =>
    withEmailsToday(NOTIFY.emailsPerDay - 1, async () => {
      const doFetch = vi.fn<typeof fetch>(async () => new Response("{}", { status: 200 }));
      const mailer = createMailer(withKey, doFetch);
      expect(await mailer.send(email, "test")).toBe(true); // the last slot
      expect(await mailer.send(email, "test")).toBe(false);
      expect(doFetch).toHaveBeenCalledOnce();
    }));

  it("returns false, never throws, when Resend fails or is unreachable", async () =>
    withEmailsToday(0, async () => {
      const failing = vi.fn<typeof fetch>(async () => new Response("no", { status: 500 }));
      expect(await createMailer(withKey, failing).send(email, "test")).toBe(false);
      const down = vi.fn<typeof fetch>(async () => {
        throw new Error("network");
      });
      expect(await createMailer(withKey, down).send(email, "test")).toBe(false);
    }));
});
