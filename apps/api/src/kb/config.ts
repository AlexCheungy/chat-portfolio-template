import type { Pooling } from "./types";

export type RetrievalConfig = {
  /** Workers AI embedding model. */
  model: string;
  /**
   * Only the bge models have this option. CLS and mean pooling give vectors that can't be compared
   * with each other, so the index and every query must use the same one. "none" for other models.
   */
  pooling: Pooling;
  /** Text put in front of each query before embedding (some models want an instruction here). */
  queryPrefix: string;
  /** How many chunks to retrieve. */
  k: number;
  /** How many whole entries the model sees, ranked by their best chunk (see `wholeEntries`). */
  maxEntries: number;
  /** Below this top-1 score the assistant should say "I don't have that" instead of answering. */
  minScore: number;
};

/**
 * Single source of truth for retrieval. The ingest script, the eval and (from Phase 4) the Worker
 * all read this, so query vectors and index vectors can't drift apart.
 *
 * Chosen by measuring six embedding models on the fixture corpus (see the PRD, Phase 2): Qwen3 had
 * the widest gap between relevant and unrelated questions (lowest correct top-1 0.435, highest
 * off-topic 0.274), so a fixed cutoff works. The bge models retrieve well but squeeze every score
 * into about 0.45–0.6, which leaves no usable cutoff.
 *
 * minScore is tuned on the fictional fixture corpus; re-tune it once the real knowledge base and
 * real questions exist (`npm run kb:eval`).
 */
export const RETRIEVAL: RetrievalConfig = {
  model: "@cf/qwen/qwen3-embedding-0.6b",
  pooling: "none",
  queryPrefix: "",
  k: 4,
  maxEntries: 4, // = k: every entry retrieval finds reaches the model
  minScore: 0.4,
};
