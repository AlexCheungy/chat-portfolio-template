import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type RefObject } from "react";
import { track } from "../analytics";
import { useLive } from "../live";
import { site } from "../site";
import { getChatClient } from "./client";
import { initialState, reducer, type ChatState, type Message } from "./reducer";
import { newOwnerMessages, shouldPoll, toMessages } from "./restore";
import { loadSeenOwnerIds, loadThreadId, saveSeenOwnerId, saveThreadId } from "./storage";
import { mountTurnstile, type TurnstileHandle } from "./turnstile";

// Dev-only query switches so every state can be reached without the real API.
const devMock = () => (import.meta.env.DEV ? new URLSearchParams(window.location.search).get("mock") : null);

// A reply-email link (?reopen=<token>). Read once at load: StrictMode reruns the restore effect after
// the first run has already stripped it from the address bar.
let reopenToken = new URLSearchParams(window.location.search).get("reopen");

function init(): ChatState {
  const mock = devMock();
  if (mock === "budget") return initialState("leave_question");
  if (mock === "owner-replied") {
    const seeded: Message[] = [
      { kind: "visitor", id: "s0", text: `Why did ${site.ownerName} leave their last role?` },
      { kind: "referral", id: "s1", reason: "sensitive_topic", replyWithinDays: 2, notify: "idle" },
      { kind: "owner", id: "s2", text: `Sample reply: this is where ${site.ownerName}'s own answer would appear, in ${site.ownerName}'s words.`, seen: false },
    ];
    return reducer(initialState(), { type: "seed", messages: seeded });
  }
  return initialState();
}

export function useChat(turnstileEl: RefObject<HTMLElement | null>) {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const client = useMemo(() => getChatClient(), []);
  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  const turnstile = useRef<TurnstileHandle | null>(null);
  // Once the server has accepted this visitor (a thread event), its cookie replaces Turnstile.
  const acceptedRef = useRef(false);

  useEffect(() => {
    const el = turnstileEl.current;
    if (!el) return;
    const handle = mountTurnstile(el, site.turnstileSiteKey);
    turnstile.current = handle;
    // StrictMode mounts twice in dev, so the cleanup must remove the widget.
    return () => {
      handle.remove();
      turnstile.current = null;
    };
  }, [turnstileEl]);

  useEffect(() => {
    threadRef.current = state.threadId;
    stateRef.current = state;
  }, [state]);
  useEffect(() => () => abortRef.current?.abort(), []);

  // Bring back the visitor's thread after a reload, or from a reply-email link on any device.
  // The cookie authorizes the read; a valid reopen link sets that cookie first.
  useEffect(() => {
    if (devMock()) return;
    const controller = new AbortController(); // StrictMode runs this twice; the first fetch is aborted
    const token = reopenToken;
    if (token) {
      // Out of the address bar, history and later Referer headers at once.
      const url = new URL(window.location.href);
      url.searchParams.delete("reopen");
      window.history.replaceState(window.history.state, "", url);
    }
    (async () => {
      if (token) {
        const reopened = await client.reopen(token, controller.signal).catch(() => null);
        if (controller.signal.aborted) return;
        reopenToken = null;
        if (reopened) saveThreadId(reopened); // a bad link falls back to whatever thread is stored
      }
      const id = loadThreadId();
      if (!id) return;
      const res = await client.thread(id, controller.signal);
      if (controller.signal.aborted) return;
      if (!res) return saveThreadId(null);
      acceptedRef.current = true; // the cookie already passed Turnstile
      const messages = toMessages(res.messages, loadSeenOwnerIds(), site.replyWithinDays, res.notify);
      dispatch({ type: "restore", threadId: res.threadId, humanMode: res.humanMode, messages });
    })().catch(() => {}); // the visitor just starts fresh
    return () => controller.abort();
  }, [client]);

  // While a reply could arrive, a socket rings on any change to this thread (an owner reply).
  const livePath =
    state.threadId && shouldPoll(state) ? `/api/thread/live?id=${encodeURIComponent(state.threadId)}` : null;
  const [nudges, setNudges] = useState(0);
  const live = useLive(livePath, () => setNudges((n) => n + 1));

  // Check for the owner's reply while one could arrive, the tab is visible and nothing is streaming:
  // on each nudge, or on a timer while the socket is down.
  const pollable = state.phase === "idle" && shouldPoll(state);
  const pollThread = state.threadId;
  useEffect(() => {
    const threadId = pollThread;
    if (!pollable || !threadId) return;
    let controller: AbortController | null = null;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      controller?.abort();
      const current = new AbortController();
      controller = current;
      try {
        const res = await client.thread(threadId, current.signal);
        if (!res || current.signal.aborted) return;
        const messages = newOwnerMessages(stateRef.current, res.messages, loadSeenOwnerIds());
        dispatch({ type: "poll", humanMode: res.humanMode, messages });
      } catch {
        // a failed poll is retried on the next tick
      }
    };
    // A nudge during a stream reruns this once the turn ends and pollable is true again.
    if (nudges > 0) void tick();
    const timer = live ? undefined : setInterval(() => void tick(), site.pollSeconds * 1000);
    const onVisible = () => void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      controller?.abort();
    };
  }, [pollable, pollThread, client, live, nudges]);

  const run = useCallback(
    async (question: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const turnstileToken = acceptedRef.current ? undefined : ((await turnstile.current?.take()) ?? undefined);
        if (controller.signal.aborted) return;
        const req = { question, threadId: threadRef.current, turnstileToken };
        for await (const event of client.ask(req, controller.signal)) {
          if (controller.signal.aborted) return;
          if (event.type === "thread") {
            if (!threadRef.current) track("chat_start"); // a brand-new thread the server accepted
            acceptedRef.current = true;
            saveThreadId(event.threadId);
          }
          dispatch({ type: "event", event });
        }
      } catch {
        if (controller.signal.aborted) return;
        dispatch({ type: "failed", error: "unreachable" });
      }
    },
    [client],
  );

  const send = useCallback(
    (raw: string) => {
      const question = raw.trim();
      if (!question || state.phase === "streaming") return;
      dispatch({ type: "send", question });
      void run(question);
    },
    [run, state.phase],
  );

  const retry = useCallback(
    (question: string) => {
      dispatch({ type: "retry" });
      void run(question);
    },
    [run],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    dispatch({ type: "stopped" });
  }, []);

  const markSeen = useCallback((id: string) => {
    saveSeenOwnerId(id);
    dispatch({ type: "markSeen", id });
  }, []);

  const requestNotify = useCallback(
    async (id: string, email: string) => {
      dispatch({ type: "notify", id, state: "sending" });
      const controller = new AbortController();
      try {
        await client.notify(threadRef.current ?? "", email, controller.signal);
        dispatch({ type: "notify", id, state: "done" });
      } catch {
        dispatch({ type: "notify", id, state: "idle" });
      }
    },
    [client],
  );

  return { state, send, retry, stop, markSeen, requestNotify };
}
