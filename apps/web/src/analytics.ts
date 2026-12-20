// First-party analytics: one small POST per page load and per new chat thread. No cookie: the session
// id lives in sessionStorage (this tab only). The server keeps no IP. Failures are ignored.
import type { EventKind, EventRequest } from "./contract";

const SESSION = "chatportfolio.session";
type SessionStore = Pick<Storage, "getItem" | "setItem">;

function safeSession(): SessionStore | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function sessionId(storage: SessionStore | null = safeSession()): string {
  try {
    const existing = storage?.getItem(SESSION);
    if (existing) return existing;
    const id = crypto.randomUUID();
    storage?.setItem(SESSION, id);
    return id;
  } catch {
    return crypto.randomUUID(); // storage blocked: each event counts as its own session
  }
}

export function eventBody(
  kind: EventKind,
  loc: Pick<Location, "pathname" | "search">,
  referrer: string,
  session: string,
): EventRequest {
  return {
    kind,
    sessionId: session,
    path: loc.pathname,
    ref: new URLSearchParams(loc.search).get("ref"),
    referrer: referrer || null,
  };
}

export function track(kind: EventKind): void {
  const body = eventBody(kind, window.location, document.referrer, sessionId());
  void fetch("/api/event", {
    method: "POST",
    keepalive: true, // lets the request finish if the page unloads
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {});
}
