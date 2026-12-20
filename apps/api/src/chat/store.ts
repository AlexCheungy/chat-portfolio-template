// D1 queries for the chat. Timestamps are `new Date().toISOString()`, so `>` compares them as text.
import { usageUpsert } from "../llm/usage";
import type { AnswerResult } from "./answer";
import { CHAT } from "./config";
import type { HistoryLine } from "./prompt";

export async function getVisitor(
  db: D1Database,
  id: string,
): Promise<{ id: string; verified_at: string | null } | null> {
  return db
    .prepare("SELECT id, verified_at FROM visitors WHERE id = ?")
    .bind(id)
    .first<{ id: string; verified_at: string | null }>();
}

export async function upsertVerifiedVisitor(db: D1Database, id: string, now: string) {
  await db
    .prepare(
      "INSERT INTO visitors (id, created_at, verified_at) VALUES (?1, ?2, ?2) ON CONFLICT(id) DO UPDATE SET verified_at = excluded.verified_at",
    )
    .bind(id, now)
    .run();
}

export async function countVisitorQuestions(
  db: D1Database,
  visitorId: string,
  minuteAgo: string,
  dayAgo: string,
): Promise<{ minute: number; day: number }> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(m.created_at > ?1), 0) AS minute, COUNT(*) AS day
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE c.visitor_id = ?3 AND m.sender = 'visitor' AND m.created_at > ?2`,
    )
    .bind(minuteAgo, dayAgo, visitorId)
    .first<{ minute: number; day: number }>();
  return { minute: row?.minute ?? 0, day: row?.day ?? 0 };
}

/** The visitor's own conversation, or null if it is missing or someone else's. */
export async function getOwnedConversation(
  db: D1Database,
  id: string,
  visitorId: string,
): Promise<{ human_mode: number } | null> {
  return db
    .prepare("SELECT human_mode FROM conversations WHERE id = ? AND visitor_id = ?")
    .bind(id, visitorId)
    .first<{ human_mode: number }>();
}

export type ThreadRow = {
  id: string;
  sender: "visitor" | "assistant" | "owner";
  text: string;
  outcome: "answered" | "referred" | "off_topic" | "stopped" | "error" | null;
  reason: string | null;
  sources: string | null; // JSON array of chunk ids
  top_score: number | null;
  created_at: string;
  corrected_at: string | null;
  provider: string | null;
  model: string | null;
};

/** Every message of a thread, oldest first. */
export async function loadThreadRows(db: D1Database, conversationId: string): Promise<ThreadRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, sender, text, outcome, reason, sources, top_score, created_at, corrected_at, provider, model
       FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid`,
    )
    .bind(conversationId)
    .all<ThreadRow>();
  return results;
}

export async function createConversation(
  db: D1Database,
  id: string,
  visitorId: string,
  now: string,
) {
  await db
    .prepare(
      "INSERT INTO conversations (id, visitor_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
    )
    .bind(id, visitorId, now)
    .run();
}

/** The last few visitor and assistant lines, oldest first, as context for a follow-up. */
export async function loadHistory(db: D1Database, conversationId: string): Promise<HistoryLine[]> {
  const { results } = await db
    .prepare(
      `SELECT sender, text, outcome FROM messages
       WHERE conversation_id = ? AND sender IN ('visitor', 'assistant')
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .bind(conversationId, CHAT.historyMessages)
    .all<{ sender: "visitor" | "assistant"; text: string; outcome: string | null }>();
  return results
    .reverse()
    .filter((row) => row.text || row.outcome === "referred")
    .map((row) => ({
      sender: row.sender,
      text: row.outcome === "referred" ? "(referred to the owner)" : row.text,
    }));
}

export async function insertVisitorMessage(
  db: D1Database,
  message: { id: string; conversationId: string; text: string; now: string },
) {
  await db
    .prepare(
      "INSERT INTO messages (id, conversation_id, sender, text, created_at) VALUES (?, ?, 'visitor', ?, ?)",
    )
    .bind(message.id, message.conversationId, message.text, message.now)
    .run();
}

export async function tokensUsedToday(db: D1Database, day: string): Promise<number> {
  const row = await db
    .prepare("SELECT tokens FROM usage_daily WHERE day = ?")
    .bind(day)
    .first<{ tokens: number }>();
  return row?.tokens ?? 0;
}

/** Statements for one atomic `db.batch`: the assistant row, a flag if referred, usage, thread time. */
export function finishTurn(
  db: D1Database,
  turn: {
    messageId: string;
    conversationId: string;
    now: string;
    result: AnswerResult | null; // null: the turn failed
    tokens: number;
  },
): D1PreparedStatement[] {
  const { messageId, conversationId, now, result, tokens } = turn;
  const statements = [
    db
      .prepare(
        `INSERT INTO messages (id, conversation_id, sender, text, outcome, reason, sources, top_score, tokens, ttft_ms, provider, model, created_at)
         VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        messageId,
        conversationId,
        result?.text ?? "",
        result?.outcome ?? "error",
        result?.reason ?? null,
        result ? JSON.stringify(result.cited) : null,
        result?.topScore ?? null,
        tokens,
        result?.ttftMs ?? null,
        result?.provider ?? null,
        result?.model ?? null,
        now,
      ),
  ];
  if (result?.reason === "follow_up") {
    // One open flag per human-mode thread, however many messages the visitor sends.
    statements.push(
      db
        .prepare(
          `INSERT INTO flags (id, conversation_id, message_id, reason, created_at)
           SELECT ?1, ?2, ?3, 'follow_up', ?4
           WHERE NOT EXISTS (SELECT 1 FROM flags WHERE conversation_id = ?2 AND status = 'open')`,
        )
        .bind(crypto.randomUUID(), conversationId, messageId, now),
    );
  } else if (result?.outcome === "referred" && result.reason) {
    statements.push(
      db
        .prepare(
          "INSERT INTO flags (id, conversation_id, message_id, reason, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(crypto.randomUUID(), conversationId, messageId, result.reason, now),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO usage_daily (day, requests, tokens) VALUES (?, 1, ?)
         ON CONFLICT(day) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens`,
      )
      .bind(now.slice(0, 10), tokens),
    db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").bind(now, conversationId),
  );
  // Per-provider counts: the chain skips a link once its own daily limit is reached.
  if (result?.provider) statements.push(usageUpsert(db, result.provider, now.slice(0, 10), tokens));
  return statements;
}
