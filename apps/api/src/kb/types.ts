export type EntryKind = "work" | "project" | "skill" | "education" | "faq" | "status" | "about";

/** How the bge models turn token vectors into one vector; "none" for models without the option. */
export type Pooling = "cls" | "mean" | "none";

/** One searchable piece of the knowledge base (an entry, or one `##` section of it). */
export type ChunkMeta = {
  /** `entry-id` or `entry-id#section-slug`; unique across the corpus. */
  id: string;
  entryId: string;
  title: string;
  heading: string | null;
  kind: EntryKind;
  /** `YYYY-MM` or `YYYY-MM-DD`; how fresh the fact is. */
  asOf: string | null;
  tags: string[];
  /** Where the fact came from, e.g. "resume" or "owner-confirmed". */
  source: string;
  /** The text that gets embedded and, in Phase 4, shown to the model. */
  text: string;
};

export type IndexChunk = ChunkMeta & {
  /** Base64 of a little-endian float32 array, already normalized to unit length. */
  vector: string;
};

export type KbIndex = {
  version: 1;
  model: string;
  pooling: Pooling;
  /** Prefix that must be put in front of every query before embedding it. */
  queryPrefix: string;
  dims: number;
  /** sha256 of model, pooling, prefix and every chunk id and text; detects a stale index. */
  contentHash: string;
  chunks: IndexChunk[];
};

export type Hit = {
  chunk: ChunkMeta;
  /** Cosine similarity, -1 to 1 (higher is closer). */
  score: number;
};
