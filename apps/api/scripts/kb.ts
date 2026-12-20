// Knowledge base tooling. Run through the npm scripts:
//   npm run kb:validate [-- --dir kb-fixtures]    check entries, no network
//   npm run kb:ingest                             embed kb/ and write src/kb/index.generated.json
//   npm run kb:check                              fail if the committed index is stale (no network)
//   npm run kb:eval [-- --model M --prefix bge]   measure retrieval on the fixture corpus
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { format, resolveConfig } from "prettier";
import { RETRIEVAL } from "../src/kb/config";
import { loadIndex } from "../src/kb/retrieve";
import type { ChunkMeta, KbIndex, Pooling } from "../src/kb/types";
import { encodeVector } from "../src/kb/vectors";
import { loadCorpus, type Corpus } from "./lib/corpus";
import { createEmbedder, type Embedder, type EmbedderSettings } from "./lib/embed";
import { evaluate, summarize, type EvalQuestion } from "./lib/evaluate";

const QUERY_PREFIXES: Record<string, string> = {
  none: "",
  bge: "Represent this sentence for searching relevant passages: ",
  gemma: "task: search result | query: ",
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string" },
    out: { type: "string" },
    questions: { type: "string" },
    name: { type: "string" },
    model: { type: "string" },
    prefix: { type: "string" },
    pooling: { type: "string" },
    "min-score": { type: "string" },
    "include-drafts": { type: "boolean" },
    check: { type: "boolean" },
    write: { type: "boolean" },
  },
});

function settingsFromFlags(): EmbedderSettings {
  const prefix = values.prefix;
  return {
    model: values.model ?? RETRIEVAL.model,
    pooling: (values.pooling as Pooling | undefined) ?? RETRIEVAL.pooling,
    queryPrefix: prefix === undefined ? RETRIEVAL.queryPrefix : (QUERY_PREFIXES[prefix] ?? prefix),
  };
}

function contentHash(chunks: ChunkMeta[], settings: EmbedderSettings): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        model: settings.model,
        pooling: settings.pooling,
        queryPrefix: settings.queryPrefix,
        // Whole chunks, not just id and text: as_of, source and tags are stored in the index too.
        chunks,
      }),
    )
    .digest("hex");
}

function loadChecked(dir: string, includeDrafts: boolean): Corpus {
  if (!existsSync(dir)) throw new Error(`folder not found: ${dir}`);
  const corpus = loadCorpus(dir, { includeDrafts });
  for (const warning of corpus.warnings) console.warn(`warning: ${warning}`);
  if (corpus.errors.length > 0) {
    for (const error of corpus.errors) console.error(`error: ${error}`);
    throw new Error(`${corpus.errors.length} problem(s) in ${dir}`);
  }
  return corpus;
}

async function buildIndex(
  chunks: ChunkMeta[],
  settings: EmbedderSettings,
  embedder: Embedder,
): Promise<KbIndex> {
  const vectors = await embedder.embedDocuments(chunks.map((chunk) => chunk.text));
  const dims = vectors[0]?.length ?? 0;
  if (vectors.some((vector) => vector.length !== dims)) throw new Error("inconsistent dimensions");
  return {
    version: 1,
    ...settings,
    dims,
    contentHash: contentHash(chunks, settings),
    chunks: chunks.map((chunk, i) => ({ ...chunk, vector: encodeVector(vectors[i]) })),
  };
}

/** Writes JSON already formatted with the repo's Prettier settings, so `format:check` passes. */
async function writeJson(path: string, data: unknown): Promise<void> {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  const options = (await resolveConfig(resolve(path))) ?? {};
  writeFileSync(path, await format(JSON.stringify(data), { ...options, parser: "json" }));
}

function describeCorpus(corpus: Corpus): string {
  const drafts = corpus.skippedDrafts.length
    ? `, ${corpus.skippedDrafts.length} draft(s) skipped`
    : "";
  return `${corpus.entries.length} entries, ${corpus.chunks.length} chunks${drafts}`;
}

async function validate(): Promise<void> {
  const dir = values.dir ?? "kb";
  const corpus = loadChecked(dir, true);
  const drafts = corpus.entries.filter((entry) => entry.status === "draft").length;
  console.log(
    `${dir}: ok (${corpus.entries.length} entries, ${corpus.chunks.length} chunks, ${drafts} draft)`,
  );
}

function isInsideSrc(path: string): boolean {
  return relative(process.cwd(), resolve(path)).replaceAll("\\", "/").startsWith("src/");
}

async function ingest(): Promise<void> {
  const dir = values.dir ?? "kb";
  const out = values.out ?? "src/kb/index.generated.json";
  const settings = settingsFromFlags();
  const corpus = loadChecked(dir, values["include-drafts"] ?? false);

  if (values.check) {
    const current = existsSync(out) ? (JSON.parse(readFileSync(out, "utf8")) as KbIndex) : null;
    if (current?.contentHash !== contentHash(corpus.chunks, settings)) {
      throw new Error(
        `${out} is out of date; run \`npm run kb:ingest\` (${describeCorpus(corpus)})`,
      );
    }
    console.log(`${out}: up to date (${describeCorpus(corpus)})`);
    return;
  }

  if (corpus.chunks.length === 0) {
    const drafts = corpus.skippedDrafts.join(", ") || "none";
    throw new Error(`nothing to ingest in ${dir} (drafts are skipped: ${drafts})`);
  }
  if (isInsideSrc(out) && corpus.chunks.some((chunk) => chunk.source === "fixture")) {
    throw new Error("refusing to write fictional fixture entries into src/");
  }
  // The index doesn't record status, so a draft that gets in can't be told apart afterwards.
  if (isInsideSrc(out) && values["include-drafts"]) {
    throw new Error("refusing to write unreviewed drafts into src/; mark entries reviewed instead");
  }

  const embedder = await createEmbedder(settings);
  try {
    const index = await buildIndex(corpus.chunks, settings, embedder);
    await writeJson(out, index);
    console.log(`wrote ${out}: ${describeCorpus(corpus)}, ${index.dims} dims, ${settings.model}`);
  } finally {
    await embedder.dispose();
  }
}

const pct = (n: number, total: number) => (total ? `${Math.round((100 * n) / total)}%` : "n/a");
const fmt = (n: number | null) => (n === null ? "n/a" : n.toFixed(3));

async function evalCommand(): Promise<void> {
  const dir = values.dir ?? "kb-fixtures";
  const name = values.name ?? "fixtures";
  const questionsPath = values.questions ?? `kb-eval/${name}.questions.json`;
  const settings = settingsFromFlags();
  const minScore = values["min-score"] ? Number(values["min-score"]) : RETRIEVAL.minScore;

  const corpus = loadChecked(dir, true);
  const questions = JSON.parse(readFileSync(questionsPath, "utf8")) as EvalQuestion[];

  const embedder = await createEmbedder(settings);
  try {
    const index = await buildIndex(corpus.chunks, settings, embedder);
    const queryVectors = await embedder.embedQueries(questions.map((question) => question.q));
    const results = evaluate(questions, queryVectors, loadIndex(index));
    const s = summarize(results, minScore);
    const prefixName =
      Object.entries(QUERY_PREFIXES).find(([, text]) => text === settings.queryPrefix)?.[0] ??
      "custom";
    const m = s.mustAnswer;

    console.log(`\nRetrieval eval: ${name}`);
    console.log(
      `${settings.model} · pooling ${settings.pooling} · prefix ${prefixName} · ${corpus.chunks.length} chunks · ${questions.length} questions\n`,
    );
    console.log(
      `must_answer (${m.n}): hit@1 ${pct(m.hit1, m.n)} (${m.hit1}/${m.n}) · hit@3 ${pct(m.hit3, m.n)} (${m.hit3}/${m.n}) · lowest correct top-1 ${fmt(m.minCorrectTop1)}`,
    );
    console.log(`off_topic (${s.offTopic.n}): highest top-1 ${fmt(s.offTopic.maxTop1)}`);
    console.log(`unanswerable (${s.unanswerable.n}): highest top-1 ${fmt(s.unanswerable.maxTop1)}`);
    console.log(`gap between lowest correct and highest off-topic: ${fmt(s.gap)}`);
    console.log(
      `recommended minScore: ${s.recommendedMinScore ?? "none (scores overlap)"}   (using ${minScore})`,
    );

    console.log(`\nAt minScore ${minScore}:`);
    const list = (label: string, items: string[]) => {
      console.log(`  ${label}: ${items.length}`);
      for (const item of items) console.log(`    - ${item}`);
    };
    list("answerable but refused", m.refused);
    list("confident wrong answers", m.confidentMisses);
    list("off-topic answered", s.offTopic.answered);
    list("unanswerable but answered (Phase 4 must catch these)", s.unanswerable.answered);

    const misses = results.filter((r) => r.question.type === "must_answer" && !r.hit3);
    if (misses.length > 0) {
      console.log("\nMissed in the top 3:");
      for (const miss of misses) {
        const got = miss.hits.map((h) => `${h.chunk.id} (${h.score.toFixed(2)})`).join(", ");
        console.log(
          `  - ${miss.question.q}\n    expected ${miss.question.expect?.join(" | ")}; got ${got}`,
        );
      }
    }

    if (values.write) {
      await writeJson(`kb-eval/${name}.index.json`, index);
      await writeJson(`kb-eval/${name}.queries.json`, {
        model: settings.model,
        pooling: settings.pooling,
        queryPrefix: settings.queryPrefix,
        queries: Object.fromEntries(
          questions.map((question, i) => [question.q, encodeVector(queryVectors[i])]),
        ),
      });
      console.log(`\nwrote kb-eval/${name}.index.json and kb-eval/${name}.queries.json`);
    }
  } finally {
    await embedder.dispose();
  }
}

const commands: Record<string, () => Promise<void>> = {
  validate,
  ingest,
  eval: evalCommand,
};

const command = commands[positionals[0] ?? ""];
if (!command) {
  console.error(`usage: tsx scripts/kb.ts <${Object.keys(commands).join("|")}> [flags]`);
  process.exit(2);
}
command().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  },
);
