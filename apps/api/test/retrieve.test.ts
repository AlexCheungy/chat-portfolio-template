import { describe, expect, it } from "vitest";
import { loadIndex, search, wholeEntries } from "../src/kb/retrieve";
import type { IndexChunk, KbIndex } from "../src/kb/types";
import { encodeVector, normalize } from "../src/kb/vectors";

function chunk(id: string, vector: number[]): IndexChunk {
  return {
    id,
    entryId: id,
    title: id,
    heading: null,
    kind: "faq",
    asOf: null,
    tags: [],
    source: "test",
    text: id,
    vector: encodeVector(normalize(vector)),
  };
}

function makeIndex(chunks: IndexChunk[], dims = 2): KbIndex {
  return {
    version: 1,
    model: "test",
    pooling: "cls",
    queryPrefix: "",
    dims,
    contentHash: "test",
    chunks,
  };
}

const index = loadIndex(
  makeIndex([
    chunk("east", [1, 0]),
    chunk("north", [0, 1]),
    chunk("northeast", [1, 1]),
    chunk("west", [-1, 0]),
  ]),
);

describe("search", () => {
  it("returns the closest chunks first", () => {
    const hits = search([1, 0.1], index, { k: 3 });
    expect(hits.map((h) => h.chunk.id)).toEqual(["east", "northeast", "north"]);
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
  });

  it("scores by cosine similarity regardless of query length", () => {
    const short = search([1, 0], index, { k: 1 })[0];
    const long = search([500, 0], index, { k: 1 })[0];
    expect(short.chunk.id).toBe("east");
    expect(long.score).toBeCloseTo(short.score);
    expect(short.score).toBeCloseTo(1);
  });

  it("limits results to k and copes with k larger than the index", () => {
    expect(search([1, 0], index, { k: 2 })).toHaveLength(2);
    expect(search([1, 0], index, { k: 99 })).toHaveLength(4);
  });

  it("drops hits below minScore", () => {
    const hits = search([1, 0], index, { k: 4, minScore: 0.5 });
    expect(hits.map((h) => h.chunk.id)).toEqual(["east", "northeast"]);
  });

  it("keeps index order for equal scores", () => {
    const tied = loadIndex(makeIndex([chunk("first", [1, 0]), chunk("second", [1, 0])]));
    expect(search([1, 0], tied).map((h) => h.chunk.id)).toEqual(["first", "second"]);
  });

  it("returns nothing for an empty index or k of 0", () => {
    expect(search([1, 0], loadIndex(makeIndex([])))).toEqual([]);
    expect(search([1, 0], index, { k: 0 })).toEqual([]);
  });

  it("throws when the query has the wrong number of dimensions", () => {
    expect(() => search([1, 0, 0], index)).toThrow(/dims/);
  });

  it("does not expose raw vectors on hits", () => {
    const [hit] = search([1, 0], index, { k: 1 });
    expect(hit.chunk).not.toHaveProperty("vector");
  });
});

describe("loadIndex", () => {
  it("rejects a chunk whose vector doesn't match the index dimensions", () => {
    expect(() => loadIndex(makeIndex([chunk("bad", [1, 0, 0])], 2))).toThrow(/bad/);
  });
});

describe("wholeEntries", () => {
  const section = (entryId: string, heading: string, body: string, vector: number[]) => ({
    ...chunk(`${entryId}#${heading.toLowerCase()}`, vector),
    entryId,
    title: `${entryId} title`,
    heading,
    text: `${entryId} title — ${heading}\n${body}`,
  });
  const kb = loadIndex(
    makeIndex([
      section("job", "Role", "Engineer, 2022-2023.", [1, 0]),
      section("job", "Work", "Built the RAG service.", [0, 1]),
      section("other", "Role", "Designer.", [1, 1]),
      section("third", "Role", "Writer.", [-1, 0]),
    ]),
  );

  it("passes every section of a matched entry, keeping the best hit's id and score", () => {
    const [first] = wholeEntries(search([1, 0], kb, { k: 1 }), kb, 3);
    expect(first.chunk.id).toBe("job#role");
    expect(first.score).toBeCloseTo(1);
    expect(first.chunk.text).toBe(
      "job title\n## Role\nEngineer, 2022-2023.\n\n## Work\nBuilt the RAG service.",
    );
  });

  it("lists each entry once, in hit order, up to the limit", () => {
    const hits = search([1, 0.1], kb, { k: 4 });
    expect(wholeEntries(hits, kb, 3).map((p) => p.chunk.entryId)).toEqual([
      "job",
      "other",
      "third",
    ]);
    expect(wholeEntries(hits, kb, 2).map((p) => p.chunk.entryId)).toEqual(["job", "other"]);
    expect(wholeEntries([], kb, 3)).toEqual([]);
  });
});
