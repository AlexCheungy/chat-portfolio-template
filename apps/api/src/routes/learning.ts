// Learning loop endpoints: the admin Learning view, answer retire, chips editor, and the public
// chips list. Admin handlers run after identity is checked (see routes/admin.ts).
import { CHAT } from "../chat/config";
import type {
  AdminLearningResponse,
  Chip,
  ChipsResponse,
  CorrectRequest,
  SaveAnswerRequest,
} from "../contract";
import { isUuid, json, apiError, readJsonObject, sameOriginJson } from "../lib/http";
import { log } from "../lib/log";
import { listAnswers, listCorrections, retireAnswer } from "../learning/bank";
import { getChips, replaceChipsStatements } from "../learning/chips";
import { LEARNING } from "../learning/config";

const methodNotAllowed = (allow: string) => apiError(405, "method_not_allowed", { allow });
const RETIRE_PATH = /^\/answers\/([^/]+)\/retire$/;

async function learningResponse(db: D1Database): Promise<AdminLearningResponse> {
  const [answers, corrections, chips] = await Promise.all([
    listAnswers(db),
    listCorrections(db, LEARNING.correctionsLimit),
    getChips(db),
  ]);
  return { answers, corrections, chips };
}

/** A trimmed non-empty string within `max` characters: the string, or the error response. */
function text(value: unknown, max: number): string | Response {
  if (typeof value !== "string" || !value.trim()) return apiError(400, "bad_request");
  return value.trim().length > max ? apiError(413, "too_long") : value.trim();
}

export function parseSaveAnswer(body: Record<string, unknown>): SaveAnswerRequest | Response {
  if (!isUuid(body.messageId)) return apiError(400, "bad_request");
  const question = text(body.question, LEARNING.maxQuestionChars);
  if (question instanceof Response) return question;
  const answer = text(body.answer, LEARNING.maxAnswerChars);
  if (answer instanceof Response) return answer;
  return { messageId: body.messageId, question, answer };
}

export function parseCorrect(body: Record<string, unknown>): CorrectRequest | Response {
  if (!isUuid(body.messageId) || typeof body.saveToBank !== "boolean") {
    return apiError(400, "bad_request");
  }
  const question = text(body.question, LEARNING.maxQuestionChars);
  if (question instanceof Response) return question;
  const reply = text(body.text, CHAT.maxOwnerReplyChars);
  if (reply instanceof Response) return reply;
  if (body.saveToBank && reply.length > LEARNING.maxAnswerChars) return apiError(413, "too_long");
  return { messageId: body.messageId, question, text: reply, saveToBank: body.saveToBank };
}

function parseChips(body: Record<string, unknown>): Chip[] | null {
  const list = body.chips;
  if (!Array.isArray(list) || list.length > LEARNING.chips.max) return null;
  const chips: Chip[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== "object" || item === null) return null;
    const { question, topic } = item as Record<string, unknown>;
    if (typeof question !== "string") return null;
    const q = question.trim();
    if (!q || q.length > LEARNING.chips.maxQuestionChars) return null;
    if (topic !== null && topic !== undefined && typeof topic !== "string") return null;
    const t = typeof topic === "string" ? topic.trim() : "";
    if (t.length > LEARNING.chips.maxTopicChars) return null;
    if (seen.has(q.toLowerCase())) return null; // duplicate
    seen.add(q.toLowerCase());
    chips.push({ question: q, topic: t || null });
  }
  return chips;
}

export async function handleLearningAdmin(
  request: Request,
  env: Env,
  path: string,
): Promise<Response> {
  const db = env.DB;
  if (path === "/learning") {
    if (request.method !== "GET") return methodNotAllowed("GET");
    return json(await learningResponse(db));
  }

  const isChips = path === "/chips";
  if (request.method !== (isChips ? "PUT" : "POST")) {
    return methodNotAllowed(isChips ? "PUT" : "POST");
  }
  if (!sameOriginJson(request)) return apiError(403, "forbidden");
  const retire = RETIRE_PATH.exec(path);
  if (!isChips && !retire) return apiError(404, "not_found");
  if (retire && !isUuid(retire[1])) return apiError(400, "bad_request");
  const body = await readJsonObject(request, CHAT.maxAdminBodyBytes);
  if (body instanceof Response) return body;

  if (retire) {
    if ((await retireAnswer(db, retire[1], new Date().toISOString())) === 0) {
      return apiError(404, "not_found");
    }
    log("info", "answer_retired");
  } else {
    const chips = parseChips(body);
    if (!chips) return apiError(400, "bad_request");
    await db.batch(replaceChipsStatements(db, chips));
    log("info", "chips_saved", { count: chips.length });
  }
  return json(await learningResponse(db));
}

// GET /api/chips: public, so the home page can show the owner's list. Empty means "use the built-in chips".
export async function handleChips(env: Env): Promise<Response> {
  try {
    const body: ChipsResponse = { chips: await getChips(env.DB) };
    return json(body, 200, { "cache-control": `public, max-age=${LEARNING.chips.cacheSeconds}` });
  } catch (err) {
    log("error", "chips_failed", { message: err instanceof Error ? err.message : String(err) });
    return json({ chips: [] } satisfies ChipsResponse); // no-store (json default): the fe falls back
  }
}
