// The answer bank: owner-verified Q&As in D1, embedded once when saved and merged into retrieval
// as extra passages (source "owner-verified"). They go through the same citation and link checks
// as knowledge-base passages. See the Phase 9 plan, Decisions 1 and 2.
import type { AdminAnswer, AdminCorrection } from "../contract";
import { getIndex } from "../kb/bundled";
import { RETRIEVAL } from "../kb/config";
import { buildEmbeddingInput, parseEmbeddingResponse } from "../kb/embedding";
import type { LoadedIndex } from "../kb/retrieve";
import type { ChunkMeta } from "../kb/types";
import { decodeVector, encodeVector } from "../kb/vectors";
import { log } from "../lib/log";
import { LEARNING } from "./config";

export type Embed = (text: string) => Promise<Float32Array>;

export async function embedDocument(ai: Ai, text: string): Promise<Float32Array> {
  // RETRIEVAL.model is a plain string; the generated Ai type wants a literal model name.
  const run = ai.run.bind(ai) as unknown as (model: string, input: unknown) => Promise<unknown>;
  const response = await run(RETRIEVAL.model, buildEmbeddingInput(RETRIEVAL, "document", [text]));
  return parseEmbeddingResponse(response, 1)[0];
}

/** The first line is a label that `wholeEntries` drops and replaces with the title. */
export const bankText = (question: string, answer: string) =>
  `${LEARNING.bankTitle}\nQuestion: ${question}\nAnswer: ${answer}`;

type BankRow = { id: string; question: string; answer: string; created_at: string };

export const bankChunk = (row: BankRow): ChunkMeta => ({
  id: `bank:${row.id}`,
  entryId: `bank:${row.id}`,
  title: LEARNING.bankTitle,
  heading: null,
  kind: "faq",
  asOf: row.created_at.slice(0, 10),
  tags: [],
  source: LEARNING.bankSource,
  text: bankText(row.question, row.answer),
});

export async function saveAnswer(
  db: D1Database,
  embed: Embed,
  entry: {
    question: string;
    answer: string;
    conversationId: string | null;
    messageId: string | null;
    now: string;
    vector?: Float32Array; // precomputed by the caller (correct embeds before its batch)
  },
): Promise<string> {
  const vector = entry.vector ?? (await embed(bankText(entry.question, entry.answer)));
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO answer_bank (id, question, answer, conversation_id, message_id, model, vector, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      entry.question,
      entry.answer,
      entry.conversationId,
      entry.messageId,
      RETRIEVAL.model,
      encodeVector(vector),
      entry.now,
    )
    .run();
  return id;
}

// shortcut: every chat turn reads all live bank rows (one D1 query, N rows read); cache per isolate
// if the bank passes a few hundred entries.
export async function loadBankEntries(
  db: D1Database,
  dims: number = getIndex().dims,
): Promise<LoadedIndex["entries"]> {
  const { results } = await db
    .prepare(
      `SELECT id, question, answer, vector, created_at FROM answer_bank
       WHERE retired_at IS NULL AND model = ? ORDER BY created_at`,
    )
    .bind(RETRIEVAL.model)
    .all<BankRow & { vector: string }>();
  const entries: LoadedIndex["entries"] = [];
  for (const row of results) {
    const vector = decodeVector(row.vector);
    if (vector.length !== dims) {
      log("warn", "answer_bank_dims_skipped", { id: row.id });
      continue;
    }
    entries.push({ chunk: bankChunk(row), vector });
  }
  return entries;
}

/** Retired rows included: old threads and the auditor still need to resolve what was cited. */
export async function bankChunksById(
  db: D1Database,
  ids: string[],
): Promise<Map<string, ChunkMeta>> {
  const wanted = [...new Set(ids.filter((id) => id.startsWith("bank:")).map((id) => id.slice(5)))];
  const map = new Map<string, ChunkMeta>();
  if (wanted.length === 0) return map;
  const { results } = await db
    .prepare(
      `SELECT id, question, answer, created_at FROM answer_bank
       WHERE id IN (${wanted.map(() => "?").join(",")})`,
    )
    .bind(...wanted)
    .all<BankRow>();
  for (const row of results) map.set(`bank:${row.id}`, bankChunk(row));
  return map;
}

export async function listAnswers(db: D1Database): Promise<AdminAnswer[]> {
  const { results } = await db
    .prepare(
      `SELECT id, question, answer, conversation_id, created_at FROM answer_bank
       WHERE retired_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .bind(LEARNING.listLimit)
    .all<BankRow & { conversation_id: string | null }>();
  return results.map((row) => ({
    id: row.id,
    question: row.question,
    answer: row.answer,
    conversationId: row.conversation_id,
    createdAt: row.created_at,
  }));
}

/** Returns how many rows changed (0: unknown or already retired). */
export async function retireAnswer(db: D1Database, id: string, now: string): Promise<number> {
  const result = await db
    .prepare("UPDATE answer_bank SET retired_at = ? WHERE id = ? AND retired_at IS NULL")
    .bind(now, id)
    .run();
  return result.meta.changes;
}

export async function listCorrections(db: D1Database, limit: number): Promise<AdminCorrection[]> {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.conversation_id, m.text, m.sources, m.corrected_at,
         (SELECT v.text FROM messages v WHERE v.conversation_id = m.conversation_id
            AND v.sender = 'visitor' AND (v.created_at < m.created_at
              OR (v.created_at = m.created_at AND v.rowid < m.rowid))
            ORDER BY v.created_at DESC, v.rowid DESC LIMIT 1) AS question
       FROM messages m WHERE m.corrected_at IS NOT NULL
       ORDER BY m.corrected_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<{
      id: string;
      conversation_id: string;
      text: string;
      sources: string | null;
      corrected_at: string;
      question: string | null;
    }>();
  return results.map((row) => ({
    messageId: row.id,
    conversationId: row.conversation_id,
    question: row.question,
    wrongAnswer: row.text,
    cited: row.sources ? (JSON.parse(row.sources) as string[]) : [],
    correctedAt: row.corrected_at,
  }));
}
