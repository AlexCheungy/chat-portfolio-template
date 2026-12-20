import { describe, expect, it } from "vitest";
import {
  CHUNK_MAX_CHARS,
  CHUNK_WARN_CHARS,
  KbError,
  chunkEntry,
  parseEntry,
  slugify,
} from "../scripts/lib/parse";

const valid = `---
id: example-job
title: Example job
kind: work
as_of: "2026-11"
tags: [typescript, llm]
source: resume
status: reviewed
---
Built things.
`;

describe("parseEntry", () => {
  it("parses a valid entry", () => {
    expect(parseEntry("example-job.md", valid)).toEqual({
      file: "example-job.md",
      id: "example-job",
      title: "Example job",
      kind: "work",
      asOf: "2026-11",
      tags: ["typescript", "llm"],
      source: "resume",
      status: "reviewed",
      body: "Built things.",
    });
  });

  it("accepts Windows line endings and a byte order mark", () => {
    const entry = parseEntry("example-job.md", `﻿${valid.replaceAll("\n", "\r\n")}`);
    expect(entry.title).toBe("Example job");
    expect(entry.body).toBe("Built things.");
  });

  it("allows tags and as_of to be left out on kinds that don't need a date", () => {
    const entry = parseEntry(
      "visa.md",
      "---\nid: visa\ntitle: Visa\nkind: faq\nsource: owner\nstatus: draft\n---\nText.\n",
    );
    expect(entry.tags).toEqual([]);
    expect(entry.asOf).toBeNull();
  });

  const cases: [string, string, RegExp][] = [
    ["a missing field", valid.replace("kind: work\n", ""), /"kind" is required/],
    ["an unknown kind", valid.replace("kind: work", "kind: hobby"), /kind "hobby"/],
    ["an unknown status", valid.replace("status: reviewed", "status: final"), /status "final"/],
    [
      "a mismatched id",
      valid.replace("id: example-job", "id: other-name"),
      /must match the file name/,
    ],
    ["an uppercase id", valid.replace("id: example-job", "id: Example_Job"), /lowercase/],
    ["a work entry without as_of", valid.replace('as_of: "2026-11"\n', ""), /as_of is required/],
    ["a malformed as_of", valid.replace('"2026-11"', '"Nov 2026"'), /as_of must be a quoted date/],
    ["an unquoted-number as_of", valid.replace('"2026-11"', "2026"), /as_of must be a quoted date/],
    [
      "an unknown key",
      valid.replace("status: reviewed", "status: reviewed\nmood: happy"),
      /unknown frontmatter key "mood"/,
    ],
    [
      "tags that aren't a list",
      valid.replace("[typescript, llm]", "typescript"),
      /tags must be a list/,
    ],
    ["no frontmatter", "Just text", /must start with a ---/],
    ["no body", valid.replace("Built things.\n", ""), /no text after the frontmatter/],
    ["invalid YAML", valid.replace("title: Example job", "title: [oops"), /not valid YAML/],
  ];
  it.each(cases)("rejects %s", (_name, input, message) => {
    const run = () => parseEntry("example-job.md", input);
    expect(run).toThrow(KbError);
    expect(run).toThrow(message);
    expect(run).toThrow(/^example-job\.md:/);
  });
});

describe("slugify", () => {
  it("lowercases, strips accents and joins words with hyphens", () => {
    expect(slugify("Why LLM engineering?")).toBe("why-llm-engineering");
    expect(slugify("Café & Co.")).toBe("cafe-co");
  });
});

function entryWithBody(body: string) {
  return parseEntry("example-job.md", valid.replace("Built things.\n", `${body}\n`));
}

describe("chunkEntry", () => {
  it("makes one chunk for an entry with no ## headings", () => {
    const { chunks } = chunkEntry(entryWithBody("Just one paragraph."));
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      id: "example-job",
      heading: null,
      text: "Example job\nJust one paragraph.",
      kind: "work",
      asOf: "2026-11",
      source: "resume",
    });
  });

  it("makes one chunk per ## section, prefixed with the title and heading", () => {
    const { chunks } = chunkEntry(
      entryWithBody("## What\nShipped X.\n\n## Why it mattered\nIt did."),
    );
    expect(chunks.map((c) => c.id)).toEqual(["example-job#what", "example-job#why-it-mattered"]);
    expect(chunks[1].text).toBe("Example job — Why it mattered\nIt did.");
  });

  it("keeps text before the first heading as its own chunk", () => {
    const { chunks } = chunkEntry(entryWithBody("Intro line.\n\n## Detail\nMore."));
    expect(chunks.map((c) => c.id)).toEqual(["example-job", "example-job#detail"]);
  });

  it("keeps ### subsections and fenced ## lines inside their section", () => {
    const { chunks } = chunkEntry(
      entryWithBody("## Main\nText.\n### Sub\nMore.\n```\n## not a heading\n```"),
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain("### Sub");
    expect(chunks[0].text).toContain("## not a heading");
  });

  it("rejects two sections with the same slug", () => {
    expect(() => chunkEntry(entryWithBody("## Same\nA.\n## same!\nB."))).toThrow(
      /rename one heading/,
    );
  });

  it("rejects an empty section", () => {
    expect(() => chunkEntry(entryWithBody("## Empty\n## Next\nText."))).toThrow(
      /section "Empty" is empty/,
    );
  });

  it("warns on long chunks and rejects oversize ones", () => {
    const long = chunkEntry(entryWithBody("word ".repeat(CHUNK_WARN_CHARS / 5 + 10)));
    expect(long.warnings).toHaveLength(1);
    expect(() => chunkEntry(entryWithBody("word ".repeat(CHUNK_MAX_CHARS / 5 + 10)))).toThrow(
      /split it with a ## heading/,
    );
  });
});
