// Saved thread rows from GET /api/thread → the messages the visitor's thread shows.
import type { ThreadMessage } from "../contract";
import type { ChatState, Message } from "./reducer";

/** Saved rows → thread messages. Error turns are skipped; they had nothing to show. */
export function toMessages(
  rows: ThreadMessage[],
  seen: Set<string>,
  replyWithinDays: number,
  notifySaved = false, // the server already has an email for this thread
): Message[] {
  return rows.flatMap((row): Message[] => {
    if (row.sender === "visitor") return [{ kind: "visitor", id: row.id, text: row.text }];
    if (row.sender === "owner") return [{ kind: "owner", id: row.id, text: row.text, seen: seen.has(row.id) }];
    if (row.outcome === "referred") {
      return [{ kind: "referral", id: row.id, reason: row.reason ?? "no_match", replyWithinDays, notify: notifySaved ? "done" : "idle" }];
    }
    if (row.outcome === "error" || !row.text) return [];
    return [{ kind: "answer", id: row.id, text: row.text, sources: row.sources, streaming: false, corrected: row.corrected, answeredBy: row.answeredBy }];
  });
}

/** Owner messages in the response that the thread doesn't show yet. */
export function newOwnerMessages(state: ChatState, rows: ThreadMessage[], seen: Set<string>): Message[] {
  const shown = new Set(state.messages.map((m) => m.id));
  return toMessages(
    rows.filter((row) => row.sender === "owner" && !shown.has(row.id)),
    seen,
    0,
  );
}

/** Whether polling can bring anything: a referral, an owner reply, or human mode. */
export const shouldPoll = (state: ChatState): boolean =>
  state.humanMode || state.messages.some((m) => m.kind === "referral" || m.kind === "owner");
