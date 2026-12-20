// Trying providers in order. Only before a link's first chunk: once text is out, switching would repeat it.
import { log } from "../lib/log";
import { LlmError, type LlmChunk, type LlmProvider } from "./groq";

export type FailureReporter = (provider: string, err: LlmError) => void;

export type ChainLink = { provider: LlmProvider; spent: boolean };
export type ChainHooks = {
  /** Counts and alerts (Phase 10). Not called for links skipped because they are spent. */
  onFailure?: FailureReporter;
  /** A 429: the caller stores a cooldown so later turns skip this link. */
  onRateLimited?: (id: string, retryAfterSec: number | null) => void;
};

/**
 * Tries links in order, skipping spent ones. The first chunk of the answering link is
 * `{ servedBy }`, so answer.ts can save which model wrote the answer.
 * If every link is skipped or fails: `rate_limited` when any was over a limit (answer.ts refers it
 * as budget_exhausted and the question is kept), else the first link's error (→ `error`).
 */
export function withChain(links: ChainLink[], hooks: ChainHooks = {}): LlmProvider {
  const first = links[0]?.provider;
  return {
    id: first?.id ?? "none",
    label: first?.label ?? "none",
    model: first?.model ?? "none",
    async *stream(messages, signal) {
      let firstErr: LlmError | null = null;
      let sawLimit = false;
      for (const { provider, spent } of links) {
        if (spent) {
          sawLimit = true;
          log("info", "llm_skip", { provider: provider.id });
          continue;
        }
        const stream = provider.stream(messages, signal);
        let head: IteratorResult<LlmChunk>;
        try {
          head = await stream.next();
        } catch (err) {
          // A visitor's Stop and code bugs are not provider failures.
          if (signal.aborted || !(err instanceof LlmError)) throw err;
          firstErr ??= err;
          if (err.kind === "rate_limited") {
            sawLimit = true;
            hooks.onRateLimited?.(provider.id, err.retryAfterSec);
          }
          hooks.onFailure?.(provider.id, err);
          log("warn", "llm_failover", { from: provider.id, kind: err.kind });
          continue;
        }
        yield { servedBy: { provider: provider.id, model: provider.model } };
        if (!head.done) yield head.value;
        yield* stream;
        return;
      }
      throw sawLimit
        ? new LlmError("rate_limited", "all providers spent")
        : (firstErr ?? new LlmError("unavailable", "no providers configured"));
    },
  };
}
