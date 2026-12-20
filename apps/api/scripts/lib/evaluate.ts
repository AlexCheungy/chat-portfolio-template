// Pure retrieval-quality maths, shared by `npm run kb:eval` and the offline test.
import { search, type LoadedIndex } from "../../src/kb/retrieve";
import type { Hit } from "../../src/kb/types";

export type QuestionType = "must_answer" | "off_topic" | "unanswerable";

export type EvalQuestion = {
  q: string;
  type: QuestionType;
  /** Chunk ids that count as a correct answer (must_answer only). */
  expect?: string[];
};

export type EvalResult = {
  question: EvalQuestion;
  hits: Hit[];
  top1: number;
  /** null for questions that have no right answer */
  hit1: boolean | null;
  hit3: boolean | null;
};

export function evaluate(
  questions: EvalQuestion[],
  vectors: Float32Array[],
  index: LoadedIndex,
): EvalResult[] {
  if (vectors.length !== questions.length) {
    throw new Error(`${questions.length} questions but ${vectors.length} query vectors`);
  }
  const knownIds = new Set(index.entries.map((entry) => entry.chunk.id));

  return questions.map((question, i) => {
    const mustAnswer = question.type === "must_answer";
    const expected = new Set(question.expect ?? []);
    if (mustAnswer) {
      if (expected.size === 0)
        throw new Error(`must_answer question has no expect: "${question.q}"`);
      for (const id of expected) {
        if (!knownIds.has(id))
          throw new Error(`unknown chunk id "${id}" in question "${question.q}"`);
      }
    }
    const hits = search(vectors[i], index, { k: 3, minScore: -1 });
    return {
      question,
      hits,
      top1: hits[0]?.score ?? -1,
      hit1: mustAnswer ? expected.has(hits[0]?.chunk.id ?? "") : null,
      hit3: mustAnswer ? hits.some((hit) => expected.has(hit.chunk.id)) : null,
    };
  });
}

export type Summary = {
  minScore: number;
  mustAnswer: {
    n: number;
    hit1: number;
    hit3: number;
    /** Answerable questions whose best score is below minScore (would wrongly be refused). */
    refused: string[];
    /** Best score at or above minScore but the wrong chunk (a confident wrong answer). */
    confidentMisses: string[];
    minCorrectTop1: number | null;
  };
  offTopic: { n: number; maxTop1: number | null; answered: string[] };
  unanswerable: { n: number; maxTop1: number | null; answered: string[] };
  /** Lowest correct must_answer top-1 minus highest off_topic top-1 (positive means they separate). */
  gap: number | null;
  recommendedMinScore: number | null;
};

const ofType = (results: EvalResult[], type: EvalQuestion["type"]) =>
  results.filter((r) => r.question.type === type);

const maxOrNull = (values: number[]) => (values.length ? Math.max(...values) : null);
const minOrNull = (values: number[]) => (values.length ? Math.min(...values) : null);

export function summarize(results: EvalResult[], minScore: number): Summary {
  const must = ofType(results, "must_answer");
  const off = ofType(results, "off_topic");
  const unanswerable = ofType(results, "unanswerable");

  const minCorrectTop1 = minOrNull(must.filter((r) => r.hit1).map((r) => r.top1));
  const maxOffTop1 = maxOrNull(off.map((r) => r.top1));
  const gap = minCorrectTop1 !== null && maxOffTop1 !== null ? minCorrectTop1 - maxOffTop1 : null;

  return {
    minScore,
    mustAnswer: {
      n: must.length,
      hit1: must.filter((r) => r.hit1).length,
      hit3: must.filter((r) => r.hit3).length,
      refused: must.filter((r) => r.top1 < minScore).map((r) => r.question.q),
      confidentMisses: must.filter((r) => r.top1 >= minScore && !r.hit1).map((r) => r.question.q),
      minCorrectTop1,
    },
    offTopic: {
      n: off.length,
      maxTop1: maxOffTop1,
      answered: off.filter((r) => r.top1 >= minScore).map((r) => r.question.q),
    },
    unanswerable: {
      n: unanswerable.length,
      maxTop1: maxOrNull(unanswerable.map((r) => r.top1)),
      answered: unanswerable.filter((r) => r.top1 >= minScore).map((r) => r.question.q),
    },
    gap,
    // Three quarters of the way up the gap: leans towards refusing when unsure.
    recommendedMinScore:
      gap !== null && gap > 0 && maxOffTop1 !== null
        ? Math.round((maxOffTop1 + 0.75 * gap) * 100) / 100
        : null,
  };
}
