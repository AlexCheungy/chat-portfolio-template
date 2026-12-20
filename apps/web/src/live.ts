// Live updates over a WebSocket "doorbell" (chat-portfolio-api src/live/room.ts). The server only ever says
// "changed"; the caller refetches through the GET it already uses for polling. While the socket is
// down (blocked, offline, hidden tab) the caller keeps polling.
import { useEffect, useRef, useState } from "react";
import type { LiveEvent } from "./contract";

const PING_MS = 30_000; // Cloudflare drops sockets idle for ~100 s
const MAX_BACKOFF_MS = 30_000;

export type LiveHandlers = { onChange(): void; onStatus(open: boolean): void };
type Doc = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
export type LiveDeps = {
  WebSocket: new (url: string) => WebSocket;
  doc: Doc;
  location: Pick<Location, "protocol" | "host">;
};

/** Keeps a socket open on `path` while the tab is visible. Returns stop(). */
export function connectLive(
  path: string,
  { onChange, onStatus }: LiveHandlers,
  deps: LiveDeps = { WebSocket, doc: document, location },
): () => void {
  const url = `${deps.location.protocol === "https:" ? "wss:" : "ws:"}//${deps.location.host}${path}`;
  const visible = () => deps.doc.visibilityState === "visible";
  let ws: WebSocket | null = null;
  let attempt = 0;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;

  // Closes the current socket without triggering a reconnect.
  const drop = () => {
    clearInterval(ping);
    clearTimeout(retry);
    const old = ws;
    ws = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    old.close(1000);
  };

  const lost = () => {
    drop();
    onStatus(false);
    if (!stopped && visible()) retry = setTimeout(open, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt++));
  };

  function open() {
    drop();
    let socket: WebSocket;
    try {
      socket = new deps.WebSocket(url);
    } catch {
      return lost(); // e.g. blocked by CSP
    }
    ws = socket;
    socket.onopen = () => {
      attempt = 0;
      onStatus(true);
      onChange(); // catch up on anything missed while closed
      ping = setInterval(() => socket.send("ping"), PING_MS);
    };
    socket.onmessage = (e: MessageEvent) => {
      if (e.data === "pong") return;
      try {
        if ((JSON.parse(String(e.data)) as LiveEvent).type === "changed") onChange();
      } catch {
        // not ours; ignore
      }
    };
    socket.onclose = socket.onerror = () => {
      if (ws === socket) lost();
    };
  }

  // A hidden tab gives up its socket (the server bills by connection time awake); visible reopens.
  const onVisibility = () => {
    if (!visible()) {
      drop();
      onStatus(false);
    } else if (!ws) {
      attempt = 0;
      open();
    }
  };
  deps.doc.addEventListener("visibilitychange", onVisibility);
  if (visible()) open();

  return () => {
    stopped = true;
    deps.doc.removeEventListener("visibilitychange", onVisibility);
    drop();
  };
}

/** True while a socket is open on `path`; null means no socket. onChange may change every render. */
export function useLive(path: string | null, onChange: () => void): boolean {
  const [connected, setConnected] = useState(false);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    if (!path) return;
    const stop = connectLive(path, { onChange: () => onChangeRef.current(), onStatus: setConnected });
    return () => {
      stop();
      setConnected(false);
    };
  }, [path]);
  return connected;
}
