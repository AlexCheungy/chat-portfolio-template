// /api/admin/*: the owner's inbox. Identity is checked before anything else, so a caller who isn't
// the admin learns nothing (not even 404 vs 400). Every POST also passes a same-origin JSON check.
import {
  dismissFlags,
  getConversation,
  handBack,
  listConversations,
  loadProviderSettings,
  loadProviderStatus,
  loadAdminMessages,
  loadFlags,
  markCorrectedStatement,
  messageSender,
  replyStatements,
} from "../admin/store";
import { ANALYTICS } from "../analytics/events";
import { analyticsReport } from "../analytics/report";
import { CHAT } from "../chat/config";
import type {
  AdminAnalyticsResponse,
  AdminInboxResponse,
  AdminMe,
  AdminProvidersResponse,
  AdminThreadResponse,
} from "../contract";
import { accessConfig, identify, type AdminIdentity } from "../lib/access";
import { signReopenToken } from "../lib/cookie";
import { apiError, isUuid, json, readJsonObject, sameOriginJson } from "../lib/http";
import { ADMIN_ROOM, acceptLive, conversationRoom, nudge } from "../live/room";
import { log } from "../lib/log";
import { configuredProviders } from "../llm/providers";
import { applyChoices, parseChoices, saveProviderChoices } from "../llm/settings";
import { embedDocument, bankText, saveAnswer, type Embed } from "../learning/bank";
import { handleLearningAdmin, parseCorrect, parseSaveAnswer } from "./learning";
import { NOTIFY } from "../notify/config";
import { createMailer, type Mailer } from "../notify/mailer";
import { replyNotice } from "../notify/messages";
import { getNotifyEmail } from "../notify/store";

export type AdminDeps = {
  identify(request: Request): Promise<AdminIdentity | null>;
  mailer: Mailer;
  /** Embeds an answer-bank passage as a document (Workers AI). */
  embed: Embed;
};

function adminDeps(env: Env): AdminDeps {
  const config = accessConfig(env);
  return {
    identify: (request) => identify(request, config),
    mailer: createMailer(env),
    embed: (text) => embedDocument(env.AI, text),
  };
}

const THREAD_PATH = /^\/conversations\/([^/]+)(?:\/(reply|dismiss|handback|correct|save-answer))?$/;

export async function handleAdmin(
  request: Request,
  env: Env,
  deps: AdminDeps = adminDeps(env),
): Promise<Response> {
  const admin = await deps.identify(request);
  if (!admin) return apiError(403, "forbidden");

  const url = new URL(request.url);
  const path = url.pathname.slice("/api/admin".length);
  const db = env.DB;

  if (path === "/me") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return json({ email: admin.email } satisfies AdminMe);
  }

  if (path === "/live") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return acceptLive(request, env, ADMIN_ROOM);
  }

  if (path === "/conversations") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    const view = url.searchParams.get("view") ?? "all";
    if (view !== "all" && view !== "flagged") return apiError(400, "bad_request");
    const conversations = await listConversations(db, view, CHAT.adminInboxLimit);
    const providers = await loadProviderStatus(db, env);
    return json({ conversations, providers } satisfies AdminInboxResponse);
  }

  if (path === "/analytics") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    const days = Number(url.searchParams.get("days") ?? ANALYTICS.defaultDays);
    if (!(ANALYTICS.allowedDays as readonly number[]).includes(days)) {
      return apiError(400, "bad_request");
    }
    return json((await analyticsReport(db, days)) satisfies AdminAnalyticsResponse);
  }

  if (path === "/providers") {
    if (request.method === "PUT") {
      if (!sameOriginJson(request)) return apiError(403, "forbidden");
      const body = await readJsonObject(request, CHAT.maxAdminBodyBytes);
      if (body instanceof Response) return body;
      const choices = parseChoices(body.providers);
      // At least one link must be able to run, or every visitor would get an error.
      if (!choices || !configuredProviders(env, applyChoices(choices)).length) {
        return apiError(400, "bad_request");
      }
      await saveProviderChoices(db, choices);
      log("info", "providers_saved", {
        order: choices
          .filter((c) => c.enabled)
          .map((c) => c.id)
          .join(","),
      });
    } else if (request.method !== "GET") return methodNotAllowed("GET, PUT");
    const providers = await loadProviderSettings(db, env);
    return json({ providers } satisfies AdminProvidersResponse);
  }

  if (path === "/learning" || path === "/chips" || path.startsWith("/answers/")) {
    return handleLearningAdmin(request, env, path);
  }

  const match = THREAD_PATH.exec(path);
  if (!match) return apiError(404, "not_found");
  const [, id, action] = match;

  if (!action) {
    if (request.method !== "GET") return methodNotAllowed("GET");
    if (!isUuid(id)) return apiError(400, "bad_request");
    const thread = await threadResponse(db, id);
    return thread ? json(thread) : apiError(404, "not_found");
  }

  if (request.method !== "POST") return methodNotAllowed("POST");
  if (!sameOriginJson(request)) return apiError(403, "forbidden");
  if (!isUuid(id)) return apiError(400, "bad_request");
  const body = await readJsonObject(request, CHAT.maxAdminBodyBytes);
  if (body instanceof Response) return body;

  let text = "";
  if (action === "reply") {
    if (typeof body.text !== "string" || !body.text.trim()) return apiError(400, "bad_request");
    text = body.text.trim();
    if (text.length > CHAT.maxOwnerReplyChars) return apiError(413, "too_long");
  }
  const save = action === "save-answer" ? parseSaveAnswer(body) : null;
  if (save instanceof Response) return save;
  const fix = action === "correct" ? parseCorrect(body) : null;
  if (fix instanceof Response) return fix;
  if (!(await getConversation(db, id))) return apiError(404, "not_found");

  const now = new Date().toISOString();
  if (save) {
    if ((await messageSender(db, save.messageId, id)) !== "owner")
      return apiError(404, "not_found");
    try {
      await saveAnswer(db, deps.embed, { ...save, conversationId: id, now });
    } catch (err) {
      return embedFailed(err);
    }
  } else if (fix) {
    if ((await messageSender(db, fix.messageId, id)) !== "assistant") {
      return apiError(404, "not_found");
    }
    // Embed before writing anything, so a Workers AI failure leaves no half-saved correction.
    let vector: Float32Array | undefined;
    if (fix.saveToBank) {
      try {
        vector = await deps.embed(bankText(fix.question, fix.text));
      } catch (err) {
        return embedFailed(err);
      }
    }
    const ownerMessageId = crypto.randomUUID();
    await db.batch([
      ...replyStatements(db, {
        messageId: ownerMessageId,
        conversationId: id,
        text: fix.text,
        now,
        humanMode: false, // the answer was wrong; the visitor can keep asking
      }),
      markCorrectedStatement(db, fix.messageId, id, now),
    ]);
    if (vector) {
      await saveAnswer(db, deps.embed, {
        question: fix.question,
        answer: fix.text,
        conversationId: id,
        messageId: ownerMessageId,
        now,
        vector,
      });
    }
    await sendReplyNotice(db, env, deps, id);
  } else if (action === "reply") {
    await db.batch(
      replyStatements(db, { messageId: crypto.randomUUID(), conversationId: id, text, now }),
    );
    await sendReplyNotice(db, env, deps, id);
  } else if (action === "dismiss") {
    await dismissFlags(db, id, now);
  } else {
    await handBack(db, id, now);
  }
  await nudge(env, conversationRoom(id)); // the visitor's open chat refetches
  log("info", `admin_${action}`, { conversationId: id });
  return json(await threadResponse(db, id));
}

// Awaited: adds Resend's latency to the owner's request, but needs no ctx. Never throws.
async function sendReplyNotice(db: D1Database, env: Env, deps: AdminDeps, id: string) {
  const to = await getNotifyEmail(db, id);
  if (!to) return;
  const expires = Math.floor(Date.now() / 1000) + NOTIFY.reopenLinkDays * 86_400;
  const token = await signReopenToken(id, expires, env.VISITOR_COOKIE_SECRET);
  await deps.mailer.send(replyNotice(to, env.SITE_URL, token), "reply_notice");
}

function embedFailed(err: unknown): Response {
  log("error", "answer_embed_failed", {
    message: err instanceof Error ? err.message : String(err),
  });
  return apiError(503, "unavailable");
}

async function threadResponse(db: D1Database, id: string): Promise<AdminThreadResponse | null> {
  const [conversation, messages, flags] = await Promise.all([
    getConversation(db, id),
    loadAdminMessages(db, id),
    loadFlags(db, id),
  ]);
  return conversation ? { conversation, messages, flags } : null;
}

const methodNotAllowed = (allow: string) => apiError(405, "method_not_allowed", { allow });
