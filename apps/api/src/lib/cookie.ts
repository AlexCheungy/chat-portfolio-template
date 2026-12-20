// The visitor id lives in the browser, signed so it can't be forged or swapped for someone else's.
import { isUuid } from "./http";

const encoder = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();
export function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    keys.set(secret, key);
  }
  return key;
}

const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export async function signVisitorId(id: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(id));
  return `${id}.${toBase64Url(signature)}`;
}

/** The visitor id if the cookie is intact, otherwise null. `verify` compares in constant time. */
export async function verifyVisitorCookie(
  value: string | null,
  secret: string,
): Promise<string | null> {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  const id = value.slice(0, dot);
  const signature = fromBase64Url(value.slice(dot + 1));
  if (dot <= 0 || !isUuid(id) || !signature) return null;
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signature,
    encoder.encode(id),
  );
  return valid ? id : null;
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/** Path=/api: only API calls carry it. Lax: not sent on cross-site POSTs. */
export const visitorCookie = (value: string, maxAgeSec: number) =>
  `vid=${value}; Path=/api; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=Lax`;

// Reopen links in reply emails. Same secret as the cookie; the "reopen:" prefix (domain separation)
// means a cookie signature can never pass as a token, or a token as a cookie.
const reopenPayload = (conversationId: string, expiresAtSec: number) =>
  encoder.encode(`reopen:${conversationId}.${expiresAtSec}`);

/** `<conversationId>.<expiresAtSec>.<base64url HMAC>` */
export async function signReopenToken(
  conversationId: string,
  expiresAtSec: number,
  secret: string,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    reopenPayload(conversationId, expiresAtSec),
  );
  return `${conversationId}.${expiresAtSec}.${toBase64Url(signature)}`;
}

/** The conversation id if the token is intact and not expired, otherwise null. */
export async function verifyReopenToken(
  token: unknown,
  secret: string,
  nowSec: number,
): Promise<string | null> {
  if (typeof token !== "string" || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [id, exp, sig] = parts;
  const signature = fromBase64Url(sig);
  if (!isUuid(id) || !/^\d+$/.test(exp) || Number(exp) <= nowSec || !signature) return null;
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signature,
    reopenPayload(id, Number(exp)),
  );
  return valid ? id : null;
}
