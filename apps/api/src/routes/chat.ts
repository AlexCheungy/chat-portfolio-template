// POST /api/chat. Every check runs before the stream opens; the turn itself runs in waitUntil
// and writes SSE frames, so the visitor sees tokens as the model produces them.
import { answer, referredEvent, type AnswerDeps, type AnswerResult } from "../chat/answer";
import { CHAT } from "../chat/config";
import type { HistoryLine } from "../chat/prompt";
import {
  countVisitorQuestions,
  createConversation,
  finishTurn,
  getOwnedConversation,
  getVisitor,
  insertVisitorMessage,
  loadHistory,
  upsertVerifiedVisitor,
} from "../chat/store";
import type { ChatEvent } from "../contract";
import { getIndex } from "../kb/bundled";
import { loadBankEntries } from "../learning/bank";
import { RETRIEVAL } from "../kb/config";
import { buildEmbeddingInput, parseEmbeddingResponse } from "../kb/embedding";
import { readCookie, signVisitorId, verifyVisitorCookie, visitorCookie } from "../lib/cookie";
import { apiError, isUuid } from "../lib/http";
import { log } from "../lib/log";
import { sseFrame } from "../lib/sse";
import { verifyTurnstile } from "../lib/turnstile";
import { ADMIN_ROOM, nudge } from "../live/room";
import { withChain } from "../llm/fallback";
import { createPromptGuard, type LlmError, type LlmProvider } from "../llm/groq";
import { reportLlmFailure } from "../llm/health";
import { buildChainLinks } from "../llm/providers";
import { loadProviderSpecs } from "../llm/settings";
import { answeredByLabel, coolDown, loadUsageToday } from "../llm/usage";
import { createMailer, type Mailer } from "../notify/mailer";
import { ownerAlert } from "../notify/messages";
import { isOnlyOpenFlag } from "../notify/store";

export type ChatDeps = Omit<AnswerDeps, "llm"> & {
  verifyTurnstile(token: string, ip: string | null): Promise<boolean>;
  mailer: Mailer;
  /** The provider chain for one turn; built per turn because it reads today's usage from D1. */
  chain(): Promise<LlmProvider>;
};

type Turn = {
  conversationId: string;
  question: string;
  history: HistoryLine[];
  day: string;
  humanMode: boolean; // the owner is replying here: the assistant stays out of it
};

async function embedQuery(ai: Ai, text: string): Promise<Float32Array> {
  // RETRIEVAL.model is a plain string; the generated Ai type wants a literal model name.
  const run = ai.run.bind(ai) as unknown as (model: string, input: unknown) => Promise<unknown>;
  const response = await run(RETRIEVAL.model, buildEmbeddingInput(RETRIEVAL, "query", [text]));
  return parseEmbeddingResponse(response, 1)[0];
}

function chatDeps(env: Env, ctx: ExecutionContext): ChatDeps {
  const mailer = createMailer(env);
  // waitUntil: counting, cooldowns and alerting must not delay the next link's first token.
  const onFailure = (provider: string, err: LlmError) =>
    ctx.waitUntil(reportLlmFailure(env, mailer, provider, err));
  return {
    name: CHAT.ownerName,
    index: getIndex(),
    embedQuery: (text) => embedQuery(env.AI, text),
    bankEntries: () => loadBankEntries(env.DB),
    chain: async () => {
      const now = new Date();
      const day = now.toISOString().slice(0, 10);
      // Read every turn, so a change on the Providers page applies to the next question.
      const [usage, specs] = await Promise.all([
        loadUsageToday(env.DB, day),
        loadProviderSpecs(env.DB),
      ]);
      return withChain(buildChainLinks(env, usage, now.toISOString(), specs), {
        onFailure,
        onRateLimited: (id, sec) => {
          const until = new Date(Date.now() + (sec ?? CHAT.chain.cooldownSec) * 1000);
          ctx.waitUntil(coolDown(env.DB, id, day, until.toISOString()));
        },
      });
    },
    trickScore: createPromptGuard({ apiKey: env.GROQ_API_KEY }),
    verifyTurnstile: (token, ip) =>
      verifyTurnstile(env.TURNSTILE_SECRET, token, ip, new URL(env.SITE_URL).hostname),
    mailer,
  };
}

type Parsed = { question: string; threadId: string | null; turnstileToken: string | null };

/** The request body, or the error response to send. */
async function parseRequest(request: Request): Promise<Parsed | Response> {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return apiError(400, "bad_request");
  }
  if (Number(request.headers.get("content-length") ?? 0) > CHAT.maxBodyBytes) {
    return apiError(413, "too_long");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > CHAT.maxBodyBytes) return apiError(413, "too_long");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return apiError(400, "bad_request");
  }
  if (typeof body !== "object" || body === null) return apiError(400, "bad_request");
  const { question, threadId, turnstileToken } = body as Record<string, unknown>;
  if (typeof question !== "string" || !question.trim()) return apiError(400, "bad_request");
  if (question.trim().length > CHAT.maxQuestionChars) return apiError(413, "too_long");
  if (threadId != null && !isUuid(threadId)) return apiError(400, "bad_request");
  if (
    turnstileToken !== undefined &&
    (typeof turnstileToken !== "string" || turnstileToken.length > CHAT.maxTurnstileTokenChars)
  ) {
    return apiError(400, "bad_request");
  }
  return {
    question: question.trim(),
    threadId: threadId ?? null,
    turnstileToken: turnstileToken || null,
  };
}

export async function handleChat(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  deps?: ChatDeps,
): Promise<Response> {
  const parsed = await parseRequest(request);
  if (parsed instanceof Response) return parsed;

  // Per-IP limit first; the IP is only a limiter key and is never stored.
  const ip = request.headers.get("cf-connecting-ip");
  if (ip && !(await env.IP_LIMITER.limit({ key: ip })).success) {
    return apiError(429, "rate_limited");
  }

  // Resolved before identity because Turnstile verification is one of the deps.
  let turnDeps: ChatDeps;
  try {
    turnDeps = deps ?? chatDeps(env, ctx);
  } catch (err) {
    log("error", "chat_deps_failed", { message: err instanceof Error ? err.message : String(err) });
    return apiError(503, "unavailable");
  }

  const db = env.DB;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();

  // Identity: a valid signed cookie for a known visitor skips Turnstile.
  const cookieId = await verifyVisitorCookie(readCookie(request, "vid"), env.VISITOR_COOKIE_SECRET);
  const known = cookieId ? await getVisitor(db, cookieId) : null;
  let visitorId: string;
  let setCookie: string | null = null;
  if (known?.verified_at) {
    visitorId = known.id;
  } else {
    if (!parsed.turnstileToken || !(await turnDeps.verifyTurnstile(parsed.turnstileToken, ip))) {
      return apiError(403, "verification_failed");
    }
    visitorId = cookieId ?? crypto.randomUUID();
    await upsertVerifiedVisitor(db, visitorId, now);
    if (!cookieId) {
      setCookie = visitorCookie(
        await signVisitorId(visitorId, env.VISITOR_COOKIE_SECRET),
        CHAT.cookieMaxAgeSec,
      );
    }
  }

  const counts = await countVisitorQuestions(
    db,
    visitorId,
    new Date(nowMs - 60_000).toISOString(),
    new Date(nowMs - 86_400_000).toISOString(),
  );
  if (counts.minute >= CHAT.visitorPerMinute || counts.day >= CHAT.visitorPerDay) {
    return apiError(429, "rate_limited");
  }

  // Someone else's (or an unknown) thread id silently starts a new thread.
  let conversationId: string;
  let history: HistoryLine[] = [];
  const owned = parsed.threadId ? await getOwnedConversation(db, parsed.threadId, visitorId) : null;
  if (parsed.threadId && owned) {
    conversationId = parsed.threadId;
    history = await loadHistory(db, conversationId);
  } else {
    conversationId = crypto.randomUUID();
    await createConversation(db, conversationId, visitorId, now);
  }

  await insertVisitorMessage(db, {
    id: crypto.randomUUID(),
    conversationId,
    text: parsed.question,
    now,
  });

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  // Not awaited: writes wait for the visitor to read, so awaiting here would deadlock.
  ctx.waitUntil(
    runTurn(
      writable.getWriter(),
      {
        conversationId,
        question: parsed.question,
        history,
        day: now.slice(0, 10),
        humanMode: owned?.human_mode === 1,
      },
      env,
      turnDeps,
    ),
  );
  return new Response(readable, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      ...(setCookie ? { "set-cookie": setCookie } : {}),
    },
  });
}

/** Never throws; always saves the assistant row; always ends the stream. */
async function runTurn(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  turn: Turn,
  env: Env,
  deps: ChatDeps,
): Promise<void> {
  const visitorGone = new AbortController();
  const send = async (event: ChatEvent) => {
    if (visitorGone.signal.aborted) return;
    try {
      await writer.write(sseFrame(event));
    } catch {
      visitorGone.abort(); // the visitor closed the tab or pressed Stop
    }
  };

  await send({ type: "thread", threadId: turn.conversationId });
  let result: AnswerResult | null = null;
  try {
    // Human mode goes first: the message is for the owner, so no retrieval or model call.
    if (turn.humanMode) {
      await send(referredEvent("follow_up"));
      result = {
        outcome: "referred",
        reason: "follow_up",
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
    } else {
      // If every link is spent or down, the chain throws rate_limited and answer.ts refers it as
      // budget_exhausted (the question is kept for the owner).
      const llm = await deps.chain();
      const turns = answer(turn.question, turn.history, { ...deps, llm }, visitorGone.signal);
      for (let step = await turns.next(); ; step = await turns.next()) {
        if (step.done) {
          result = step.value;
          break;
        }
        await send(step.value);
      }
    }
  } catch (err) {
    log("error", "chat_turn_failed", { message: err instanceof Error ? err.message : String(err) });
    await send({ type: "error", error: "unavailable" });
  }

  // Groq reports usage only on its last chunk; a cut-off stream gets a ~4 chars/token estimate.
  const estimate = (r: AnswerResult) =>
    r.promptChars ? Math.ceil(r.promptChars / 4) + Math.ceil(r.text.length / 4) : 0;
  const tokens = result ? result.tokens || estimate(result) : 0;
  const messageId = crypto.randomUUID();
  try {
    await env.DB.batch(
      finishTurn(env.DB, {
        messageId,
        conversationId: turn.conversationId,
        now: new Date().toISOString(),
        result,
        tokens,
      }),
    );
  } catch (err) {
    log("error", "chat_persist_failed", {
      message: err instanceof Error ? err.message : String(err),
    });
  }
  if (result) {
    const answeredBy =
      result.outcome === "answered" ? answeredByLabel(result.provider, result.model) : null;
    await send({ type: "done", messageId, answeredBy });
  }
  log("info", "chat_turn", {
    outcome: result?.outcome ?? "error",
    reason: result?.reason ?? null,
    topScore: result?.topScore ?? null,
    tokens,
    ttftMs: result?.ttftMs ?? null,
    trickScore: result?.trickScore ?? null,
    provider: result?.provider ?? null,
  });
  await writer.close().catch(() => {});
  // The turn (and any flag) is saved, so the admin inbox can refetch. Never throws.
  await nudge(env, ADMIN_ROOM);

  // After close, so the visitor isn't kept waiting. Only the thread's first open flag emails the
  // owner: one email per "needs attention" episode, so a visitor can't flood the inbox.
  try {
    if (result?.reason && (await isOnlyOpenFlag(env.DB, turn.conversationId, messageId))) {
      await deps.mailer.send(
        ownerAlert(env, turn.conversationId, turn.question, result.reason),
        "owner_alert",
      );
    }
  } catch (err) {
    log("error", "owner_alert_failed", {
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
