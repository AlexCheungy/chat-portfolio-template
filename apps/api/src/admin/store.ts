// D1 queries for the admin inbox. Writes that must land together return statements for one db.batch.
import type {
  AdminConversation,
  AdminFlag,
  AdminMessage,
  FlagReason,
  FlagResolution,
  FlagStatus,
  MessageOutcome,
  ProviderSetting,
  ProviderStatus,
  Sender,
} from "../contract";
import type { ProviderSpec } from "../chat/config";
import { buildProvider, configuredProviders } from "../llm/providers";
import { loadProviderSpecs } from "../llm/settings";
import { answeredByLabel, isSpent, loadUsageToday, type UsageRow } from "../llm/usage";

type ConversationRow = {
  id: string;
  created_at: string;
  updated_at: string;
  human_mode: number;
  message_count: number;
  last_question: string | null;
  last_sender: Sender | null;
  open_flags: number;
  oldest_open_flag_at: string | null;
  reasons: string | null; // GROUP_CONCAT: null when there are no open flags
  last_answered_by: string | null; // "provider model" of the newest message a model wrote
};

// Conversations with their open-flag summary. Callers add WHERE / GROUP BY / ORDER / LIMIT.
const PICK = `
SELECT c.id, c.created_at, c.updated_at, c.human_mode,
  COUNT(f.id) AS open_flags, MIN(f.created_at) AS oldest_open_flag_at,
  GROUP_CONCAT(DISTINCT f.reason) AS reasons
FROM conversations c
LEFT JOIN flags f ON f.conversation_id = c.id AND f.status = 'open'`;

// Message details for the picked rows only, so the inbox doesn't compute them for every
// conversation before the LIMIT (about 40% fewer D1 rows read at 60 conversations).
const withDetails = (picked: string) => `
WITH picked AS (${picked})
SELECT p.*,
  (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = p.id) AS message_count,
  (SELECT m.text FROM messages m WHERE m.conversation_id = p.id AND m.sender = 'visitor'
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_question,
  (SELECT m.sender FROM messages m WHERE m.conversation_id = p.id
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_sender,
  (SELECT m.provider || ' ' || m.model FROM messages m
     WHERE m.conversation_id = p.id AND m.provider IS NOT NULL
     ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_answered_by
FROM picked p
ORDER BY (p.open_flags > 0) DESC, p.oldest_open_flag_at ASC, p.updated_at DESC`;

const toAdminConversation = (row: ConversationRow): AdminConversation => ({
  id: row.id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  humanMode: row.human_mode === 1,
  messageCount: row.message_count,
  lastQuestion: row.last_question,
  lastSender: row.last_sender,
  openFlags: row.open_flags,
  oldestOpenFlagAt: row.oldest_open_flag_at,
  reasons: row.reasons ? (row.reasons.split(",") as FlagReason[]) : [],
  lastAnsweredBy: lastAnsweredBy(row.last_answered_by),
});

// Provider and model ids contain no spaces, so the first space splits them.
function lastAnsweredBy(joined: string | null): string | null {
  if (joined === null) return null;
  const space = joined.indexOf(" ");
  return answeredByLabel(joined.slice(0, space), joined.slice(space + 1));
}

/**
 * Flagged conversations first, oldest open flag first (closest to breaking the 2-day promise),
 * then the rest by most recent activity.
 */
export async function listConversations(
  db: D1Database,
  view: "flagged" | "all",
  limit: number,
): Promise<AdminConversation[]> {
  const { results } = await db
    .prepare(
      withDetails(`${PICK}
       GROUP BY c.id
       HAVING ?1 = 'all' OR COUNT(f.id) > 0
       ORDER BY (COUNT(f.id) > 0) DESC, MIN(f.created_at) ASC, c.updated_at DESC
       LIMIT ?2`),
    )
    .bind(view, limit)
    .all<ConversationRow>();
  return results.map(toAdminConversation);
}

export async function getConversation(
  db: D1Database,
  id: string,
): Promise<AdminConversation | null> {
  const row = await db
    .prepare(withDetails(`${PICK} WHERE c.id = ? GROUP BY c.id`))
    .bind(id)
    .first<ConversationRow>();
  return row ? toAdminConversation(row) : null;
}

type MessageRow = {
  id: string;
  sender: Sender;
  text: string;
  outcome: MessageOutcome | null;
  reason: FlagReason | null;
  sources: string | null;
  top_score: number | null;
  created_at: string;
  corrected_at: string | null;
  audit: "ok" | "suspect" | "unclear" | null;
  audit_note: string | null;
  banked: number;
  provider: string | null;
  model: string | null;
};

export async function loadAdminMessages(db: D1Database, id: string): Promise<AdminMessage[]> {
  const { results } = await db
    .prepare(
      `SELECT id, sender, text, outcome, reason, sources, top_score, created_at,
         corrected_at, audit, audit_note, provider, model,
         EXISTS (SELECT 1 FROM answer_bank b WHERE b.message_id = messages.id) AS banked
       FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid`,
    )
    .bind(id)
    .all<MessageRow>();
  return results.map((row) => ({
    id: row.id,
    sender: row.sender,
    text: row.text,
    outcome: row.outcome,
    reason: row.reason,
    sources: row.sources ? (JSON.parse(row.sources) as string[]) : [],
    topScore: row.top_score,
    createdAt: row.created_at,
    corrected: row.corrected_at !== null,
    audit: row.audit,
    auditNote: row.audit_note,
    banked: row.banked === 1,
    answeredBy: answeredByLabel(row.provider, row.model),
  }));
}

/** Today's usage per enabled provider, in chain order, for the inbox strip. */
export async function loadProviderStatus(
  db: D1Database,
  env: Parameters<typeof configuredProviders>[0],
): Promise<ProviderStatus[]> {
  const nowIso = new Date().toISOString();
  const [usage, specs] = await Promise.all([
    loadUsageToday(db, nowIso.slice(0, 10)),
    loadProviderSpecs(db),
  ]);
  return configuredProviders(env, specs).map((s) => providerStatus(s, usage.get(s.id), nowIso));
}

/** Every provider, off or without a key included, for the Providers page. */
export async function loadProviderSettings(
  db: D1Database,
  env: Parameters<typeof configuredProviders>[0],
): Promise<ProviderSetting[]> {
  const nowIso = new Date().toISOString();
  const [usage, specs] = await Promise.all([
    loadUsageToday(db, nowIso.slice(0, 10)),
    loadProviderSpecs(db),
  ]);
  return specs.map((spec) => ({
    ...providerStatus(spec, usage.get(spec.id), nowIso),
    enabled: spec.enabled,
    paid: spec.paid ?? false,
    missingKey: buildProvider(spec, env) ? null : spec.keyName,
  }));
}

const providerStatus = (
  spec: ProviderSpec,
  row: UsageRow | undefined,
  nowIso: string,
): ProviderStatus => ({
  id: spec.id,
  label: `${spec.modelLabel} via ${spec.providerLabel}`,
  requests: row?.requests ?? 0,
  tokens: row?.tokens ?? 0,
  dailyRequests: spec.dailyRequests,
  dailyTokens: spec.dailyTokens,
  paused: isSpent(spec, row, nowIso),
});

type FlagRow = {
  id: string;
  message_id: string;
  reason: FlagReason;
  status: FlagStatus;
  resolution: FlagResolution | null;
  created_at: string;
  resolved_at: string | null;
};

/** Newest first. */
export async function loadFlags(db: D1Database, id: string): Promise<AdminFlag[]> {
  const { results } = await db
    .prepare(
      `SELECT id, message_id, reason, status, resolution, created_at, resolved_at FROM flags
       WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC`,
    )
    .bind(id)
    .all<FlagRow>();
  return results.map((row) => ({
    id: row.id,
    messageId: row.message_id,
    reason: row.reason,
    status: row.status,
    resolution: row.resolution,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  }));
}

/**
 * The owner's reply: the message (sender set here, never from a request), human mode on, flags
 * closed. A correction passes `humanMode: false`: the answer was wrong, the visitor can keep asking.
 */
export function replyStatements(
  db: D1Database,
  reply: {
    messageId: string;
    conversationId: string;
    text: string;
    now: string;
    humanMode?: boolean;
  },
): D1PreparedStatement[] {
  const { messageId, conversationId, text, now, humanMode = true } = reply;
  return [
    db
      .prepare(
        "INSERT INTO messages (id, conversation_id, sender, text, created_at) VALUES (?, ?, 'owner', ?, ?)",
      )
      .bind(messageId, conversationId, text, now),
    db
      .prepare(
        "UPDATE conversations SET human_mode = MAX(human_mode, ?), updated_at = ? WHERE id = ?",
      )
      .bind(humanMode ? 1 : 0, now, conversationId),
    db
      .prepare(
        "UPDATE flags SET status = 'closed', resolution = 'replied', resolved_at = ? WHERE conversation_id = ? AND status = 'open'",
      )
      .bind(now, conversationId),
  ];
}

/** Marks an assistant answer wrong. The join on conversation and sender is what makes `messageId` safe. */
export function markCorrectedStatement(
  db: D1Database,
  messageId: string,
  conversationId: string,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      "UPDATE messages SET corrected_at = ? WHERE id = ? AND conversation_id = ? AND sender = 'assistant'",
    )
    .bind(now, messageId, conversationId);
}

/** The sender of a message in this conversation, or null if it isn't one of its messages. */
export async function messageSender(
  db: D1Database,
  messageId: string,
  conversationId: string,
): Promise<Sender | null> {
  const row = await db
    .prepare("SELECT sender FROM messages WHERE id = ? AND conversation_id = ?")
    .bind(messageId, conversationId)
    .first<{ sender: Sender }>();
  return row?.sender ?? null;
}

export async function dismissFlags(db: D1Database, conversationId: string, now: string) {
  await db
    .prepare(
      "UPDATE flags SET status = 'dismissed', resolution = 'dismissed', resolved_at = ? WHERE conversation_id = ? AND status = 'open'",
    )
    .bind(now, conversationId)
    .run();
}

export async function handBack(db: D1Database, conversationId: string, now: string) {
  await db
    .prepare("UPDATE conversations SET human_mode = 0, updated_at = ? WHERE id = ?")
    .bind(now, conversationId)
    .run();
}

/** Closes open flags created before `cutoff`. Returns how many it closed. */
export async function expireFlags(db: D1Database, cutoff: string, now: string): Promise<number> {
  const result = await db
    .prepare(
      "UPDATE flags SET status = 'closed', resolution = 'expired', resolved_at = ?1 WHERE status = 'open' AND created_at < ?2",
    )
    .bind(now, cutoff)
    .run();
  return result.meta.changes;
}
