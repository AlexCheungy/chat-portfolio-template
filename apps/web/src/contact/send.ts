// POST /api/contact for the footer form.
import type { ContactErrorCode, ContactRequest } from "../contract";

const CODES: ContactErrorCode[] = ["bad_request", "too_long", "verification_failed", "rate_limited", "unavailable", "forbidden"];

/** "sent", or the error code; anything unexpected (network, non-JSON) counts as unavailable. */
export async function sendContact(
  req: ContactRequest,
  doFetch: typeof fetch = (input, init) => fetch(input, init),
): Promise<"sent" | ContactErrorCode> {
  try {
    const res = await doFetch("/api/contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    if (res.ok) return "sent";
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return CODES.find((code) => code === body?.error) ?? "unavailable";
  } catch {
    return "unavailable";
  }
}
