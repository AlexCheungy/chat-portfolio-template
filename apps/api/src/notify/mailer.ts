// Plain-text email through Resend's REST API: one fetch, no SDK. Never throws; false means not sent.
import { log } from "../lib/log";
import { NOTIFY } from "./config";
import { takeEmailSlot } from "./store";

export type Email = { to: string; subject: string; text: string; replyTo?: string };
export type Mailer = { send(email: Email, kind: string): Promise<boolean> }; // kind is for logs only

export function createMailer(
  env: Env,
  doFetch: typeof fetch = (input, init) => fetch(input, init),
): Mailer {
  return {
    async send(email, kind) {
      // No key (local dev, tests): log and stop, so nothing is ever sent by accident.
      if (!env.RESEND_API_KEY) {
        log("info", "email_skipped", { kind });
        return false;
      }
      const day = new Date().toISOString().slice(0, 10);
      if (!(await takeEmailSlot(env.DB, day, NOTIFY.emailsPerDay))) {
        log("warn", "email_cap_reached", { kind });
        return false;
      }
      try {
        const res = await doFetch(NOTIFY.resendUrl, {
          method: "POST",
          headers: {
            authorization: `Bearer ${env.RESEND_API_KEY}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            from: env.EMAIL_FROM,
            to: [email.to],
            subject: email.subject,
            text: email.text,
            ...(email.replyTo ? { reply_to: email.replyTo } : {}),
          }),
        });
        if (res.ok) {
          log("info", "email_sent", { kind });
          return true;
        }
        log("error", "email_failed", { kind, status: res.status });
      } catch (err) {
        log("error", "email_failed", {
          kind,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    },
  };
}
