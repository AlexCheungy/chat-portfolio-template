// Node-only: reads a folder of knowledge base markdown files.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ChunkMeta } from "../../src/kb/types";
import { chunkEntry, parseEntry, type Entry } from "./parse";

export type Corpus = {
  entries: Entry[];
  chunks: ChunkMeta[];
  warnings: string[];
  /** Every problem found, so one run reports all of them. */
  errors: string[];
  /** Ids of entries left out because they are still drafts. */
  skippedDrafts: string[];
};

/**
 * Loads every `*.md` entry in `dir`, in file-name order so output is deterministic.
 * Files starting with `_` (templates) and README.md are not entries.
 * Draft entries are skipped unless `includeDrafts` is set.
 */
export function loadCorpus(dir: string, options: { includeDrafts?: boolean } = {}): Corpus {
  const corpus: Corpus = { entries: [], chunks: [], warnings: [], errors: [], skippedDrafts: [] };
  const files = readdirSync(dir)
    .filter(
      (name) => name.endsWith(".md") && !name.startsWith("_") && name.toLowerCase() !== "readme.md",
    )
    .sort();

  for (const name of files) {
    try {
      const entry = parseEntry(name, readFileSync(join(dir, name), "utf8"));
      const { chunks, warnings } = chunkEntry(entry);
      corpus.warnings.push(...warnings);
      if (entry.status === "draft" && !options.includeDrafts) {
        corpus.skippedDrafts.push(entry.id);
        continue;
      }
      corpus.entries.push(entry);
      corpus.chunks.push(...chunks);
    } catch (error) {
      corpus.errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return corpus;
}
