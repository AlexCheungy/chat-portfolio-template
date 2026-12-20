// The knowledge-base index bundled into the Worker, decoded once per isolate.
import rawIndex from "./index.generated.json";
import { RETRIEVAL } from "./config";
import { loadIndex, type LoadedIndex } from "./retrieve";
import type { ChunkMeta, KbIndex } from "./types";

let index: LoadedIndex | null = null;
export function getIndex(): LoadedIndex {
  if (!index) {
    const raw = rawIndex as unknown as KbIndex;
    if (raw.model !== RETRIEVAL.model) {
      throw new Error(`index built with ${raw.model}, retrieval uses ${RETRIEVAL.model}`);
    }
    index = loadIndex(raw);
  }
  return index;
}

const byId = new WeakMap<LoadedIndex, Map<string, ChunkMeta>>();
/** Chunk metadata by id, built once per index. */
export function chunkById(loaded: LoadedIndex): Map<string, ChunkMeta> {
  let map = byId.get(loaded);
  if (!map) {
    map = new Map(loaded.entries.map((e) => [e.chunk.id, e.chunk]));
    byId.set(loaded, map);
  }
  return map;
}
