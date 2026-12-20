// How to talk to a Workers AI embedding model. Pure (no network), and shared by the ingest script
// and (from Phase 4) the Worker, so both build model inputs and read replies the same way.
import type { Pooling } from "./types";
import { normalize } from "./vectors";

export type EmbeddingSettings = {
  model: string;
  pooling: Pooling;
  /** Put in front of every query (not chunk text) before embedding. */
  queryPrefix: string;
};

export type EmbeddingKind = "document" | "query";

/** Qwen3 embedding takes an instruction that describes what the search is for. */
export const QWEN_QUERY_INSTRUCTION =
  "Given a question about a person's work, projects or background, retrieve the passage that answers it";

/**
 * The second argument to `env.AI.run(model, input)` for one batch of texts.
 * The models disagree on input: bge wants `pooling`, embeddinggemma and bge-m3 take plain `text`,
 * and Qwen3 splits the corpus (`documents`) from questions (`queries` plus an instruction).
 */
export function buildEmbeddingInput(
  settings: EmbeddingSettings,
  kind: EmbeddingKind,
  texts: string[],
): Record<string, unknown> {
  if (settings.model.includes("qwen3-embedding")) {
    return kind === "document"
      ? { documents: texts }
      : {
          queries: texts.map((text) => settings.queryPrefix + text),
          instruction: QWEN_QUERY_INSTRUCTION,
        };
  }
  const batch = kind === "query" ? texts.map((text) => settings.queryPrefix + text) : texts;
  return settings.pooling === "none" ? { text: batch } : { text: batch, pooling: settings.pooling };
}

/** Checks the model's reply has one numeric vector per input text, and normalizes each one. */
export function parseEmbeddingResponse(response: unknown, expected: number): Float32Array[] {
  const data = (response as { data?: unknown } | null)?.data;
  const valid =
    Array.isArray(data) &&
    data.length === expected &&
    data.every(
      (row) => Array.isArray(row) && row.length > 0 && row.every((n) => typeof n === "number"),
    );
  if (!valid) throw new Error("unexpected response shape from the Workers AI embedding model");
  return (data as number[][]).map((row) => normalize(row));
}
