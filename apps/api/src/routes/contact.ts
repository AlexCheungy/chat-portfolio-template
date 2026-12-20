// POST /api/contact: the footer form. Not stored: it goes straight to the owner by email, with
// reply_to set to the sender. Turnstile is always required; a filled honeypot gets a fake success.
import type { OkResponse } from "../contract";
import { apiError, json, readJsonObject, sameOriginJson } from "../lib/http";
import { log } from "../lib/log";
import { verifyTurnstile } from "../lib/turnstile";
import { isEmail, NOTIFY } from "../notify/config";
import { createMailer, type Mailer } from "../notify/mailer";
import { contactEmail } from "../notify/messages";

export type ContactDeps = {
  verifyTurnstile(token: string, ip: string | null): Promise<boolean>;
  mailer: Mailer;
};

function contactDeps(env: Env): ContactDeps {
  return {
    verifyTurnstile: (token, ip) =>
      verifyTurnstile(env.TURNSTILE_SECRET, token, ip, new URL(env.SITE_URL).hostname),
    mailer: createMailer(env),
  };
}

export async function handleContact(
  request: Request,
  env: Env,
  deps: ContactDeps = contactDeps(env),
): Promise<Response> {
  if (!sameOriginJson(request)) return apiError(403, "forbidden");
  const body = await readJsonObject(request, NOTIFY.maxBodyBytes);
  if (body instanceof Response) return body;

  if (typeof body.website === "string" && body.website !== "") {
    log("info", "contact_honeypot");
    return json({ ok: true } satisfies OkResponse); // bots see success
  }

  const { name, turnstileToken } = body;
  const email = typeof body.email === "string" ? body.email.trim() : null;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!isEmail(email) || !message) return apiError(400, "bad_request");
  if (message.length > NOTIFY.contact.maxMessageChars) return apiError(413, "too_long");
  if (
    name !== undefined &&
    name !== null &&
    (typeof name !== "string" || name.length > NOTIFY.contact.maxNameChars)
  ) {
    return apiError(400, "bad_request");
  }
  if (
    typeof turnstileToken !== "string" ||
    !turnstileToken ||
    turnstileToken.length > NOTIFY.maxTurnstileTokenChars
  ) {
    return apiError(400, "bad_request");
  }

  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await env.IP_LIMITER.limit({ key: ip })).success) {
    return apiError(429, "rate_limited");
  }
  if (!(await deps.verifyTurnstile(turnstileToken, ip))) {
    return apiError(403, "verification_failed");
  }

  const sent = await deps.mailer.send(
    contactEmail(env, {
      name: typeof name === "string" ? name.trim() || null : null,
      email,
      message,
    }),
    "contact",
  );
  if (!sent) return apiError(503, "unavailable");
  return json({ ok: true } satisfies OkResponse);
}
