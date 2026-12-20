import { RETRIEVAL } from "./config";
import type { ChunkMeta, Hit, KbIndex } from "./types";
import { decodeVector, dot, normalize } from "./vectors";

export type LoadedIndex = {
  model: string;
  dims: number;
  entries: { chunk: ChunkMeta; vector: Float32Array }[];
};

/** Decodes every vector once. Call this at startup (module scope), not per request. */
export function loadIndex(raw: KbIndex): LoadedIndex {
  const entries = raw.chunks.map(({ vector, ...chunk }) => {
    const decoded = decodeVector(vector);
    if (decoded.length !== raw.dims) {
      throw new Error(`chunk ${chunk.id} has ${decoded.length} dims, index says ${raw.dims}`);
    }
    return { chunk, vector: decoded };
  });
  return { model: raw.model, dims: raw.dims, entries };
}

/**
 * Brute-force nearest neighbours: score every chunk against the query and keep the best `k`.
 * Fine for a few hundred chunks (well under a millisecond), so no vector database is needed.
 * Highest score first; equal scores keep their order in the index; hits below `minScore` are dropped.
 */
export function search(
  query: ArrayLike<number>,
  index: LoadedIndex,
  options: { k?: number; minScore?: number } = {},
): Hit[] {
  const k = options.k ?? RETRIEVAL.k;
  const minScore = options.minScore ?? -1;
  if (index.entries.length === 0 || k <= 0) return [];
  if (query.length !== index.dims) {
    throw new Error(`query has ${query.length} dims, index has ${index.dims}`);
  }

  const unit = normalize(query);
  return index.entries
    .map((entry, order) => ({ chunk: entry.chunk, score: dot(unit, entry.vector), order }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .filter((hit) => hit.score >= minScore)
    .slice(0, k)
    .map(({ chunk, score }) => ({ chunk, score }));
}

/**
 * Turns chunk hits into whole-entry passages for the model. Questions match best on one section
 * ("What did Pat do at Acme Cloud?" on the one-line Role section), but the answer is in the entry's
 * other sections. Entries are ranked by their best hit; each passage keeps that hit's chunk id and
 * score, so citations and source chips still name a real chunk.
 */
export function wholeEntries(hits: Hit[], index: LoadedIndex, maxEntries: number): Hit[] {
  const passages: Hit[] = [];
  for (const hit of hits) {
    if (passages.length >= maxEntries) break;
    if (passages.some((p) => p.chunk.entryId === hit.chunk.entryId)) continue;
    const sections = index.entries
      .filter((e) => e.chunk.entryId === hit.chunk.entryId)
      .map(({ chunk }) => {
        const body = chunk.text.slice(chunk.text.indexOf("\n") + 1); // drop the "Title — Heading" label
        return chunk.heading ? `## ${chunk.heading}\n${body}` : body;
      });
    passages.push({
      score: hit.score,
      chunk: { ...hit.chunk, text: `${hit.chunk.title}\n${sections.join("\n\n")}` },
    });
  }
  return passages;
}
