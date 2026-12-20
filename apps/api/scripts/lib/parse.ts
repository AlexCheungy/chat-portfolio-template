// Pure parsing and chunking of knowledge base markdown (no file or network access), so the tests
// can run it inside workerd. File reading lives in corpus.ts.
import { parse as parseYaml } from "yaml";
import type { ChunkMeta, EntryKind } from "../../src/kb/types";

export const ENTRY_KINDS: readonly EntryKind[] = [
  "work",
  "project",
  "skill",
  "education",
  "faq",
  "status",
  "about",
];
export const ENTRY_STATUSES = ["draft", "reviewed"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

/** Kinds whose facts go stale, so they must say when they were true. */
const KINDS_NEEDING_AS_OF: readonly EntryKind[] = ["work", "status"];

/** The bge models read at most 512 tokens (roughly 2,400 characters of English). */
export const CHUNK_WARN_CHARS = 1200;
export const CHUNK_MAX_CHARS = 2400;

export type Entry = {
  /** File name the entry came from, used in error messages. */
  file: string;
  id: string;
  title: string;
  kind: EntryKind;
  asOf: string | null;
  tags: string[];
  source: string;
  status: EntryStatus;
  body: string;
};

export class KbError extends Error {}

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AS_OF_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?$/;
const FRONTMATTER_KEYS = new Set(["id", "title", "kind", "as_of", "tags", "source", "status"]);

function fail(file: string, message: string): never {
  throw new KbError(`${file}: ${message}`);
}

function fileStem(file: string): string {
  const name = file.split(/[\\/]/).pop() ?? file;
  return name.replace(/\.md$/i, "");
}

export function slugify(heading: string): string {
  return heading
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function parseEntry(file: string, raw: string): Entry {
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n([\s\S]*))?$/.exec(text);
  if (!match) fail(file, "must start with a --- frontmatter block that ends with ---");

  let data: unknown;
  try {
    data = parseYaml(match[1]);
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
    fail(file, `frontmatter is not valid YAML (${reason})`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    fail(file, "frontmatter must be a list of `key: value` lines");
  }
  const frontmatter = data as Record<string, unknown>;
  for (const key of Object.keys(frontmatter)) {
    if (!FRONTMATTER_KEYS.has(key)) fail(file, `unknown frontmatter key "${key}"`);
  }

  const requireString = (key: string): string => {
    const value = frontmatter[key];
    if (typeof value !== "string" || value.trim() === "") {
      fail(file, `"${key}" is required and must be a non-empty string`);
    }
    return value.trim();
  };

  const id = requireString("id");
  if (!ID_PATTERN.test(id)) fail(file, `id "${id}" must be lowercase words joined by hyphens`);
  if (id !== fileStem(file)) fail(file, `id "${id}" must match the file name "${fileStem(file)}"`);

  const kind = requireString("kind") as EntryKind;
  if (!ENTRY_KINDS.includes(kind)) {
    fail(file, `kind "${kind}" must be one of: ${ENTRY_KINDS.join(", ")}`);
  }
  const status = requireString("status") as EntryStatus;
  if (!ENTRY_STATUSES.includes(status)) {
    fail(file, `status "${status}" must be one of: ${ENTRY_STATUSES.join(", ")}`);
  }

  let asOf: string | null = null;
  if (frontmatter.as_of !== undefined) {
    const value = frontmatter.as_of;
    if (typeof value !== "string" || !AS_OF_PATTERN.test(value)) {
      fail(file, `as_of must be a quoted date like "2026-11" or "2026-11-19"`);
    }
    asOf = value;
  }
  if (KINDS_NEEDING_AS_OF.includes(kind) && asOf === null) {
    fail(file, `as_of is required for kind "${kind}" (say when this was true)`);
  }

  let tags: string[] = [];
  if (frontmatter.tags !== undefined) {
    const value = frontmatter.tags;
    if (!Array.isArray(value) || !value.every((tag) => typeof tag === "string")) {
      fail(file, `tags must be a list of strings, like [typescript, llm]`);
    }
    tags = value as string[];
  }

  const body = (match[2] ?? "").trim();
  if (body === "") fail(file, "has no text after the frontmatter");

  return {
    file,
    id,
    title: requireString("title"),
    kind,
    asOf,
    tags,
    source: requireString("source"),
    status,
    body,
  };
}

/**
 * Splits an entry into chunks: one per `##` section, plus one for any text before the first `##`.
 * Each chunk's text starts with the entry title (and section heading) so it makes sense on its own.
 */
export function chunkEntry(entry: Entry): { chunks: ChunkMeta[]; warnings: string[] } {
  const sections: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }];
  let inCodeFence = false;
  for (const line of entry.body.split("\n")) {
    if (/^\s*```/.test(line)) inCodeFence = !inCodeFence;
    const heading = inCodeFence ? null : /^##\s+(.+?)\s*$/.exec(line);
    if (heading) sections.push({ heading: heading[1], lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }

  const chunks: ChunkMeta[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    const body = section.lines.join("\n").trim();
    if (section.heading === null && body === "") continue;
    if (section.heading !== null && body === "") {
      fail(entry.file, `section "${section.heading}" is empty`);
    }

    const slug = section.heading === null ? null : slugify(section.heading);
    if (section.heading !== null && !slug) {
      fail(entry.file, `heading "${section.heading}" needs some letters or digits`);
    }
    const id = slug ? `${entry.id}#${slug}` : entry.id;
    if (seen.has(id)) fail(entry.file, `two sections would both be "${id}"; rename one heading`);
    seen.add(id);

    const label = section.heading ? `${entry.title} — ${section.heading}` : entry.title;
    const text = `${label}\n${body}`;
    if (text.length > CHUNK_MAX_CHARS) {
      fail(
        entry.file,
        `"${id}" is ${text.length} characters (max ${CHUNK_MAX_CHARS}); split it with a ## heading`,
      );
    }
    if (text.length > CHUNK_WARN_CHARS) {
      warnings.push(
        `${entry.file}: "${id}" is ${text.length} characters; shorter chunks retrieve better`,
      );
    }

    chunks.push({
      id,
      entryId: entry.id,
      title: entry.title,
      heading: section.heading,
      kind: entry.kind,
      asOf: entry.asOf,
      tags: entry.tags,
      source: entry.source,
      text,
    });
  }
  return { chunks, warnings };
}
