import { log } from "./log";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
// Cloudflare's documented test secrets (always pass / always fail / token already spent). They
// answer with hostname "example.com", so the hostname check can't apply to them.
const TEST_SECRET = /^[123]x0{31}AA$/;

/**
 * Fails closed: a network error or an unexpected reply counts as not verified. `hostname` is the
 * site's own: a token solved on another site that uses the same site key (or a leaked one) fails.
 */
export async function verifyTurnstile(
  secret: string,
  token: string,
  ip: string | null,
  hostname: string,
): Promise<boolean> {
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  try {
    const res = await fetch(VERIFY_URL, { method: "POST", body: form });
    const data = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      "error-codes"?: string[];
    };
    if (data.success !== true) {
      log("warn", "turnstile_rejected", { codes: data["error-codes"] ?? [] });
      return false;
    }
    if (!TEST_SECRET.test(secret) && data.hostname !== hostname) {
      log("warn", "turnstile_wrong_hostname");
      return false;
    }
    return true;
  } catch (err) {
    log("error", "turnstile_unreachable", {
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
