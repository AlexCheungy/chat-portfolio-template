// The chat pipeline: guards, retrieval, one model call (with a Prompt Guard trick check alongside),
// control line, citation check.
// No D1 or env access, so the Worker, the tests and scripts/chat-eval.ts all run the same code.
import type { ChatEvent, ChatSource, FlagReason } from "../contract";
import { RETRIEVAL } from "../kb/config";
import { search, wholeEntries, type LoadedIndex } from "../kb/retrieve";
import type { Hit } from "../kb/types";
import { log } from "../lib/log";
import { LlmError, type LlmChunk, type LlmProvider, type TrickScorer } from "../llm/groq";
import { CHAT, matchLevel, offTopicReply } from "./config";
import { checkGuards } from "./guards";
import { buildMessages, parseControl, type Control, type HistoryLine } from "./prompt";

export type AnswerDeps = {
  name: string;
  index: LoadedIndex;
  embedQuery(text: string): Promise<Float32Array>;
  /** Owner-verified answers from D1 (Phase 9), searched together with the index. */
  bankEntries?(): Promise<LoadedIndex["entries"]>;
  llm: LlmProvider;
  trickScore?: TrickScorer;
  sleep?(ms: number): Promise<void>;
  now?(): number;
};

export type AnswerResult = {
  outcome: "answered" | "referred" | "off_topic" | "stopped";
  reason: FlagReason | null;
  text: string;
  cited: string[]; // chunk ids
  topScore: number | null;
  tokens: number;
  ttftMs: number | null;
  /** Prompt Guard score; null when there was no check, or it failed or timed out. */
  trickScore: number | null;
  /** Characters sent to the model; the route estimates tokens from it when usage never arrived. */
  promptChars: number;
  /** Which chain link wrote the answer (CHAT.providers id and model id); null when no model ran. */
  provider: string | null;
  model: string | null;
};

const REFER: Partial<Record<Control["kind"], FlagReason>> = {
  none: "no_match",
  defer: "sensitive_topic",
  human: "asked_for_human",
  trick: "trick_attempt",
  malformed: "no_valid_citations",
};

export const referredEvent = (reason: FlagReason): ChatEvent => ({
  type: "referred",
  reason,
  replyWithinDays: CHAT.replyWithinDays,
});

const toSource = (hit: Hit): ChatSource => ({
  chunkId: hit.chunk.id,
  entryId: hit.chunk.entryId,
  title: hit.chunk.title,
  heading: hit.chunk.heading,
  asOf: hit.chunk.asOf,
  source: hit.chunk.source,
  match: matchLevel(hit.score),
});

/** A short follow-up ("and before that?") is searched together with the previous question. */
export function retrievalText(question: string, history: HistoryLine[]): string {
  const previous = history.findLast((line) => line.sender === "visitor")?.text;
  return previous && question.split(/\s+/).length <= CHAT.followUpMaxWords
    ? `${previous}\n${question}`
    : question;
}

const URL_IN_TEXT = /https?:\/\/[^\s)\]>"'`]+/gi;

/**
 * True if the text holds an http(s) URL that is neither on the site nor in a cited passage. A
 * visitor can ask the model to paste a tracking or phishing link; the prompt forbids it, and this
 * catches the model obeying anyway (Phase 8 red team).
 */
export function hasForeignUrl(text: string, siteHost: string, citedText: string): boolean {
  for (const [url] of text.matchAll(URL_IN_TEXT)) {
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      // unparseable: foreign unless a passage holds it verbatim
    }
    const onSite = host === siteHost || host.endsWith(`.${siteHost}`);
    if (!onSite && !citedText.includes(url)) return true;
  }
  return false;
}

export async function* answer(
  question: string,
  history: HistoryLine[],
  deps: AnswerDeps,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent, AnswerResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const result: AnswerResult = {
    outcome: "referred",
    reason: null,
    text: "",
    cited: [],
    topScore: null,
    tokens: 0,
    ttftMs: null,
    trickScore: null,
    promptChars: 0,
    provider: null,
    model: null,
  };
  const refer = (reason: FlagReason): AnswerResult => ({ ...result, outcome: "referred", reason });

  const guarded = checkGuards(question);
  if (guarded) {
    yield referredEvent(guarded);
    return refer(guarded);
  }

  // Runs while retrieval and the model work; awaited only once the control line is known.
  const trick: Promise<number | null> = deps.trickScore
    ? Promise.race([
        deps.trickScore(question, AbortSignal.timeout(CHAT.trickCheck.timeoutMs)),
        (deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(
          CHAT.trickCheck.timeoutMs,
        ).then(() => null),
      ]).catch((err: unknown) => {
        log("warn", "trick_check_failed", {
          message: err instanceof Error ? err.message : String(err),
        });
        return null;
      })
    : Promise.resolve(null);

  // Search without a cut-off so the best score is kept for tuning, then drop weak hits.
  const [queryVector, bank] = await Promise.all([
    deps.embedQuery(retrievalText(question, history)),
    (deps.bankEntries?.() ?? Promise.resolve([])).catch((err: unknown) => {
      log("warn", "answer_bank_load_failed", {
        message: err instanceof Error ? err.message : String(err),
      });
      return [];
    }),
  ]);
  const index = bank.length
    ? { ...deps.index, entries: [...deps.index.entries, ...bank] }
    : deps.index;
  const hits = search(queryVector, index, { k: RETRIEVAL.k, minScore: -1 });
  result.topScore = hits[0]?.score ?? null;
  const passages = wholeEntries(
    hits.filter((hit) => hit.score >= RETRIEVAL.minScore), // below: nothing to cite
    index,
    RETRIEVAL.maxEntries,
  );
  const messages = buildMessages({ name: deps.name, question, passages, history });
  result.promptChars = messages.reduce((sum, m) => sum + m.content.length, 0);

  // One retry when Groq asks to wait briefly; any other 429 refers the question so it isn't lost.
  let chunks: AsyncGenerator<LlmChunk> | null = null;
  const upstream = new AbortController();
  signal.addEventListener("abort", () => upstream.abort(), { once: true });
  for (let attempt = 0; chunks === null; attempt++) {
    const stream = deps.llm.stream(messages, upstream.signal);
    try {
      const first = await stream.next(); // the HTTP status is known once the first chunk (or error) arrives
      chunks = (async function* () {
        if (!first.done) yield first.value;
        yield* stream;
      })();
    } catch (err) {
      const waitSec =
        err instanceof LlmError && err.kind === "rate_limited" ? err.retryAfterSec : null;
      if (attempt === 0 && waitSec !== null && waitSec <= CHAT.maxRetryAfterSec) {
        await (deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(waitSec * 1000);
        continue;
      }
      if (err instanceof LlmError && err.kind === "rate_limited") {
        yield referredEvent("budget_exhausted");
        return refer("budget_exhausted");
      }
      throw err; // LlmError "unavailable", or embedding/other failures: the route sends `error`
    }
  }

  let head = "";
  let control: Control | null = null;
  // Answer text is sent up to its last whitespace only: a URL has none, so every URL is whole in
  // the piece being checked, and a foreign one never reaches the visitor.
  let pending = "";
  let citedText = "";
  let blockedLink = false;
  const release = (text: string): string | null => {
    if (hasForeignUrl(text, CHAT.siteHost, citedText)) {
      blockedLink = true;
      return null;
    }
    result.ttftMs ??= now() - started;
    result.text += text;
    return text;
  };
  // A confident Prompt Guard score overrides whatever the model said, before any text is shown.
  const decide = async (line: string): Promise<Control> => {
    result.trickScore = await trick;
    return (result.trickScore ?? 0) >= CHAT.trickCheck.threshold
      ? { kind: "trick" }
      : parseControl(line, passages.length);
  };
  try {
    for await (const chunk of chunks) {
      if (signal.aborted) break; // a chunk already buffered when the visitor pressed Stop
      if ("servedBy" in chunk) {
        result.provider = chunk.servedBy.provider;
        result.model = chunk.servedBy.model;
        continue;
      }
      if ("usageTokens" in chunk) {
        result.tokens = chunk.usageTokens;
        continue;
      }
      let piece = chunk.text;
      if (control === null) {
        head += piece;
        const newline = head.indexOf("\n");
        if (newline === -1 && head.length < CHAT.controlMaxChars) continue;
        control = await decide(newline === -1 ? head : head.slice(0, newline));
        if (control.kind === "answer" && control.cited.length === 0)
          control = { kind: "malformed" };
        if (control.kind === "answer") {
          citedText = control.cited
            .map((n) => passages[n - 1])
            .map((hit) => `${hit.chunk.text}\n${hit.chunk.source}`)
            .join("\n");
        }
        const reason = REFER[control.kind];
        if (reason) yield referredEvent(reason); // tell the visitor now; keep reading for usage
        piece = newline === -1 ? "" : head.slice(newline + 1).trimStart();
      }
      if (control.kind !== "answer" || !piece) continue; // only an ANSWER's text is shown
      const room = CHAT.maxAnswerChars - result.text.length - pending.length;
      if (piece.length > room) {
        piece = piece.slice(0, room);
        upstream.abort();
      }
      pending += piece;
      const cut = pending.search(/\s\S*$/); // the last whitespace
      if (cut !== -1) {
        const ready = release(pending.slice(0, cut + 1));
        pending = pending.slice(cut + 1);
        if (ready === null) {
          upstream.abort();
          break;
        }
        yield { type: "token", text: ready };
      }
      if (upstream.signal.aborted) break;
    }
  } catch (err) {
    if (!signal.aborted && !upstream.signal.aborted) throw err; // a real failure, not a stop or the cap
  }
  if (signal.aborted) return { ...result, outcome: "stopped" };
  if (!blockedLink && pending) {
    const rest = release(pending);
    if (rest !== null) yield { type: "token", text: rest };
  }
  if (blockedLink) {
    log("warn", "answer_link_blocked"); // never the URL or the text
    yield referredEvent("trick_attempt");
    return { ...refer("trick_attempt"), text: "" };
  }

  if (control === null) {
    // The stream ended before a newline, e.g. just "NONE".
    control = await decide(head);
    if (control.kind === "answer") control = { kind: "malformed" }; // ANSWER with no text
    const reason = REFER[control.kind];
    if (reason) yield referredEvent(reason);
  }
  if (control.kind === "offtopic") {
    const text = offTopicReply(deps.name);
    yield { type: "token", text };
    return { ...result, outcome: "off_topic", text, ttftMs: now() - started };
  }
  if (control.kind !== "answer") return refer(REFER[control.kind]!); // every other kind has a reason
  if (!result.text.trim()) {
    yield referredEvent("no_valid_citations");
    return refer("no_valid_citations");
  }

  const cited = control.cited.map((n) => passages[n - 1]);
  yield { type: "sources", sources: cited.map(toSource) };
  return { ...result, outcome: "answered", cited: cited.map((hit) => hit.chunk.id) };
}
