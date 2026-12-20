// Live test of the overnight auditor's prompt: 6 faithful answers and 6 with one planted error,
// judged by the real model. ~30K Groq tokens, so run it once (free cap: 200K tokens a day).
// Bar: catches at least 5 of 6 planted errors with at most 1 false alarm.
//   npm run audit:eval [-- --model <groq model id>] [-- --gap-ms 20000]
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { auditMessages, parseVerdict } from "../src/learning/audit";
import { LEARNING } from "../src/learning/config";
// The fictional corpus, so this runs before you have a knowledge base of your own.
import rawIndex from "../kb-eval/fixtures.index.json";
import { loadIndex, wholeEntries } from "../src/kb/retrieve";
import type { KbIndex } from "../src/kb/types";
import { createGroqProvider } from "../src/llm/groq";

type Case = {
  id: string;
  question: string;
  cited: string[];
  answer: string;
  expect: "ok" | "suspect";
  note: string;
};

const { values } = parseArgs({
  options: { model: { type: "string" }, "gap-ms": { type: "string" } },
});

async function main() {
  if (existsSync(".dev.vars")) process.loadEnvFile(".dev.vars");
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey)
    throw new Error("GROQ_API_KEY is empty: paste your Groq key into apps/api/.dev.vars");
  const model = values.model ?? LEARNING.audit.model;
  const gapMs = Number(values["gap-ms"] ?? LEARNING.audit.gapMs);
  const index = loadIndex(rawIndex as unknown as KbIndex);
  const cases = JSON.parse(readFileSync("kb-eval/audit.cases.json", "utf8")) as Case[];
  const llm = createGroqProvider({ apiKey, model });

  let caught = 0;
  let planted = 0;
  let falseAlarms = 0;
  let faithful = 0;
  let tokens = 0;
  console.log(`model ${model}, ${cases.length} cases, ${gapMs} ms between calls\n`);
  for (const [i, c] of cases.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, gapMs));
    const passages = c.cited.flatMap((id) => {
      const chunk = index.entries.find((e) => e.chunk.id === id)?.chunk;
      if (!chunk) throw new Error(`case ${c.id}: ${id} is not in the index`);
      return wholeEntries([{ chunk, score: 1 }], index, 1).map((h) => ({
        asOf: h.chunk.asOf,
        source: h.chunk.source,
        text: h.chunk.text,
      }));
    });
    const messages = auditMessages(passages, c.question, c.answer);
    let reply = "";
    let used = 0;
    for await (const chunk of llm.stream(messages, AbortSignal.timeout(30_000))) {
      if ("usageTokens" in chunk) used = chunk.usageTokens;
      else if ("text" in chunk) reply += chunk.text;
    }
    tokens += used;
    const verdict = parseVerdict(reply);
    const flagged = verdict.audit === "suspect";
    if (c.expect === "suspect") {
      planted++;
      if (flagged) caught++;
    } else {
      faithful++;
      if (flagged) falseAlarms++;
    }
    const right = c.expect === "suspect" ? flagged : verdict.audit === "ok";
    console.log(
      `${right ? "ok  " : "MISS"} ${c.id.padEnd(28)} expect ${c.expect.padEnd(7)} got ${verdict.audit.padEnd(7)} ${used} tokens`,
    );
  }
  console.log(
    `\ncaught ${caught}/${planted}, false alarms ${falseAlarms}/${faithful}, tokens ${tokens}`,
  );
  return caught >= 5 && falseAlarms <= 1;
}

main().then(
  (pass) => process.exit(pass ? 0 : 1),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
