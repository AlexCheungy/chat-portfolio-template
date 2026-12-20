// GET /api/thread?id=<uuid>. The vid cookie proves whose thread it is; no Turnstile, and a per-IP
// limit under its own key. Unknown, foreign and cookie-less reads all get 404.
import { matchLevel } from "../chat/config";
import { getOwnedConversation, loadThreadRows, type ThreadRow } from "../chat/store";
import type { ChatSource, FlagReason, ThreadMessage, ThreadResponse } from "../contract";
import { chunkById, getIndex } from "../kb/bundled";
import type { ChunkMeta } from "../kb/types";
import { readCookie, verifyVisitorCookie } from "../lib/cookie";
import { apiError, isUuid, json } from "../lib/http";
import { acceptLive, conversationRoom } from "../live/room";
import { log } from "../lib/log";
import { bankChunksById } from "../learning/bank";
import { answeredByLabel } from "../llm/usage";
import { getNotifyEmail } from "../notify/store";

export function toThreadMessage(row: ThreadRow, chunks: Map<string, ChunkMeta>): ThreadMessage {
  const ids = row.sources ? (JSON.parse(row.sources) as string[]) : [];
  const sources: ChatSource[] = [];
  for (const id of ids) {
    const chunk = chunks.get(id);
    if (!chunk) continue; // removed from the knowledge base since
    sources.push({
      chunkId: chunk.id,
      entryId: chunk.entryId,
      title: chunk.title,
      heading: chunk.heading,
      asOf: chunk.asOf,
      source: chunk.source,
      // shortcut: per-source scores aren't stored; the turn's best score stands in for each chip
      match: matchLevel(row.top_score ?? 0),
    });
  }
  return {
    id: row.id,
    sender: row.sender,
    text: row.text,
    outcome: row.outcome,
    reason: row.reason as FlagReason | null,
    sources,
    corrected: row.corrected_at !== null,
    answeredBy: row.outcome === "answered" ? answeredByLabel(row.provider, row.model) : null,
    createdAt: row.created_at,
  };
}

/** The visitor's own conversation named by ?id=, or the error response to send. */
async function ownedThread(request: Request, env: Env, limitKey: string) {
  const id = new URL(request.url).searchParams.get("id");
  if (!isUuid(id)) return apiError(400, "bad_request");
  // Own key prefix: a 10 s poll is 6/min, so polling never touches the chat allowance, but a loop
  // can't spend D1's daily read quota either.
  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await env.IP_LIMITER.limit({ key: `${limitKey}:${ip}` })).success) {
    return apiError(429, "rate_limited");
  }
  const visitorId = await verifyVisitorCookie(
    readCookie(request, "vid"),
    env.VISITOR_COOKIE_SECRET,
  );
  const owned = visitorId ? await getOwnedConversation(env.DB, id, visitorId) : null;
  return owned ? { id, owned } : apiError(404, "not_found");
}

// GET /api/thread/live?id=<uuid>: the same checks as GET /api/thread, then a WebSocket on the room.
export async function handleThreadLive(request: Request, env: Env): Promise<Response> {
  const thread = await ownedThread(request, env, "live");
  if (thread instanceof Response) return thread;
  return acceptLive(request, env, conversationRoom(thread.id));
}

export async function handleThread(request: Request, env: Env): Promise<Response> {
  const thread = await ownedThread(request, env, "thread");
  if (thread instanceof Response) return thread;
  const { id, owned } = thread;

  let chunks: Map<string, ChunkMeta>;
  try {
    chunks = chunkById(getIndex());
  } catch (err) {
    log("error", "thread_index_failed", {
      message: err instanceof Error ? err.message : String(err),
    });
    return apiError(503, "unavailable");
  }
  const rows = await loadThreadRows(env.DB, id);
  // Owner-verified answers live in D1, not the index: resolve any cited ones (retired included).
  const bankIds = rows.flatMap((row) => (row.sources ? (JSON.parse(row.sources) as string[]) : []));
  if (bankIds.some((cited) => cited.startsWith("bank:"))) {
    chunks = new Map([...chunks, ...(await bankChunksById(env.DB, bankIds))]);
  }
  const body: ThreadResponse = {
    threadId: id,
    humanMode: owned.human_mode === 1,
    messages: rows.map((row) => toThreadMessage(row, chunks)),
    notify: (await getNotifyEmail(env.DB, id)) !== null,
  };
  return json(body);
}
