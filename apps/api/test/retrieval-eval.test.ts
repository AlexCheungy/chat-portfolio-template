// Offline retrieval-quality test. It uses the embeddings saved by `npm run kb:eval -- --write`
// (the fixture index and the cached question vectors), so it needs no network. After changing
// kb-fixtures/, the questions, or src/kb/config.ts, re-run that command to refresh the cache.
import { describe, expect, it } from "vitest";
import { evaluate, summarize, type EvalQuestion } from "../scripts/lib/evaluate";
import index from "../kb-eval/fixtures.index.json";
import queryCache from "../kb-eval/fixtures.queries.json";
import rawQuestions from "../kb-eval/fixtures.questions.json";
import { RETRIEVAL } from "../src/kb/config";
import { loadIndex } from "../src/kb/retrieve";
import type { KbIndex } from "../src/kb/types";
import { decodeVector } from "../src/kb/vectors";

const fixtureIndex = index as unknown as KbIndex;
const questions = rawQuestions as unknown as EvalQuestion[];
const refreshHint = "run `npm run kb:eval -- --write` to refresh kb-eval/";

function run() {
  const vectors = questions.map((question) =>
    decodeVector(queryCache.queries[question.q as never] ?? ""),
  );
  return summarize(evaluate(questions, vectors, loadIndex(fixtureIndex)), RETRIEVAL.minScore);
}

describe("fixture retrieval (cached embeddings, offline)", () => {
  it("was built with the settings in src/kb/config.ts", () => {
    for (const built of [fixtureIndex, queryCache]) {
      expect(built.model, refreshHint).toBe(RETRIEVAL.model);
      expect(built.pooling, refreshHint).toBe(RETRIEVAL.pooling);
      expect(built.queryPrefix, refreshHint).toBe(RETRIEVAL.queryPrefix);
    }
  });

  it("has a cached vector for every question", () => {
    const missing = questions.filter((question) => !(question.q in queryCache.queries));
    expect(
      missing.map((question) => question.q),
      refreshHint,
    ).toEqual([]);
  });

  it("finds a correct chunk in the top 3 for at least 90% of answerable questions", () => {
    const { mustAnswer } = run();
    expect(mustAnswer.hit3 / mustAnswer.n).toBeGreaterThanOrEqual(0.9);
  });

  it("scores every off-topic question below minScore", () => {
    expect(run().offTopic.answered).toEqual([]);
  });

  it("does not refuse any answerable question", () => {
    expect(run().mustAnswer.refused).toEqual([]);
  });

  it("keeps a clear gap between relevant and off-topic scores", () => {
    expect(run().gap ?? -1).toBeGreaterThan(0.1);
  });
});
