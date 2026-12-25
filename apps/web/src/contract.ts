// GENERATED from apps/api/src/contract.ts by `npm run contract:sync`. Do not edit.
// API contract shared with chat-portfolio-web. This file is the source of truth.
// After changing it, run `npm run contract:sync` in chat-portfolio-web.

export type ApiError = { error: string };

export type HealthResponse =
  { ok: true; schemaVersion: string | null } | { ok: false; error: "db_unavailable" };

// Chat: POST /api/chat with a ChatRequest JSON body.
// 200 → text/event-stream of `data: <ChatEvent JSON>\n\n` frames:
//   answer:   thread, token…, sources, done
//   referral: thread, referred, done
//   failure:  thread, (tokens…), error
// Errors before the stream starts are JSON { error: ChatErrorCode } with 400, 403, 405, 413, 429 or 503.
export type ChatErrorCode =
  "rate_limited" | "unavailable" | "too_long" | "bad_request" | "verification_failed";

export type ChatSource = {
  chunkId: string;
  entryId: string;
  title: string;
  heading: string | null;
  asOf: string | null;
  source: string; // "resume", "owner-confirmed", or a URL
  match: 1 | 2 | 3; // fixed scale: 3 strongest
};

export type FlagReason =
  | "no_match"
  | "no_valid_citations"
  | "sensitive_topic"
  | "asked_for_human"
  | "trick_attempt"
  | "budget_exhausted"
  | "follow_up" // the visitor wrote in a thread the owner is handling (human mode)
  | "audit_suspect"; // the overnight auditor found a claim the cited passages don't support

export type ChatRequest = {
  question: string;
  threadId: string | null;
  /** Turnstile token; required until the server has accepted this visitor once. */
  turnstileToken?: string;
};

export type ChatEvent =
  | { type: "thread"; threadId: string }
  | { type: "token"; text: string }
  | { type: "sources"; sources: ChatSource[] }
  | { type: "referred"; reason: FlagReason; replyWithinDays: number }
  | {
      type: "done";
      messageId: string;
      /** e.g. "GPT-OSS 120B via Groq"; null unless the turn was answered. */
      answeredBy: string | null;
    }
  | { type: "error"; error: ChatErrorCode };

// POST /api/notify NotifyRequest → 200 OkResponse; 400 bad_request, 403 forbidden, 404 not_found
// (not yours or not flagged), 413 too_long, 429 rate_limited.
export type NotifyRequest = { threadId: string; email: string };
export type OkResponse = { ok: true };

// POST /api/reopen ReopenRequest → 200 ReopenResponse + vid cookie; 404 not_found when the link is
// invalid or expired.
export type ReopenRequest = { token: string };
export type ReopenResponse = { threadId: string };

// POST /api/contact ContactRequest → 200 OkResponse; errors JSON { error: ContactErrorCode }.
export type ContactRequest = {
  name?: string;
  email: string;
  message: string;
  turnstileToken: string;
  website?: string; // honeypot, must stay empty
};
export type ContactErrorCode =
  "bad_request" | "too_long" | "verification_failed" | "rate_limited" | "unavailable" | "forbidden";

export type Sender = "visitor" | "assistant" | "owner";
export type MessageOutcome = "answered" | "referred" | "off_topic" | "stopped" | "error";

// Visitor: GET /api/thread?id=<uuid> with the vid cookie. 200 ThreadResponse; 404 { error: "not_found" }
// when the thread is missing or belongs to someone else; 400 bad_request for a malformed id.
export type ThreadMessage = {
  id: string;
  sender: Sender;
  text: string;
  outcome: MessageOutcome | null; // assistant rows only
  reason: FlagReason | null;
  sources: ChatSource[]; // resolved from the current index; chunks no longer in it are dropped
  corrected: boolean; // the owner marked this answer wrong (a correction follows)
  answeredBy: string | null; // "GPT-OSS 120B via Groq"; answered assistant rows only
  createdAt: string;
};
export type ThreadResponse = {
  threadId: string;
  humanMode: boolean;
  messages: ThreadMessage[];
  notify: boolean; // an email is saved for this thread
};

// Admin: /api/admin/*, behind Cloudflare Access; chat-portfolio-api verifies the Access JWT on every call.
// Errors are JSON { error: AdminErrorCode } with 400, 403, 404, 405 or 413.
export type AdminErrorCode =
  "forbidden" | "not_found" | "bad_request" | "too_long" | "method_not_allowed" | "unavailable";
export type FlagStatus = "open" | "dismissed" | "closed";
export type FlagResolution = "replied" | "dismissed" | "expired";
export type AdminMe = { email: string };
export type AdminConversation = {
  id: string;
  createdAt: string;
  updatedAt: string;
  humanMode: boolean;
  messageCount: number;
  lastQuestion: string | null; // newest visitor message
  lastSender: Sender | null;
  openFlags: number;
  oldestOpenFlagAt: string | null;
  reasons: FlagReason[]; // distinct reasons of open flags
  lastAnsweredBy: string | null; // label of the newest message a model wrote
};
// GET /api/admin/conversations?view=flagged|all
export type ProviderStatus = {
  id: string;
  label: string; // "GPT-OSS 120B via Groq"
  requests: number; // today, UTC
  tokens: number;
  dailyRequests: number | null;
  dailyTokens: number | null;
  paused: boolean; // spent today or cooling down after a 429
};
// GET /api/admin/providers → 200 AdminProvidersResponse, every provider in the order they are tried
export type ProviderSetting = ProviderStatus & {
  enabled: boolean;
  paid: boolean;
  missingKey: string | null; // the secret to set before this provider can run
};
export type AdminProvidersResponse = { providers: ProviderSetting[] };
// PUT /api/admin/providers ProvidersRequest → 200 AdminProvidersResponse. Lists every provider once;
// 400 when none of those switched on has its key.
export type ProviderChoice = { id: string; enabled: boolean };
export type ProvidersRequest = { providers: ProviderChoice[] };
export type AdminInboxResponse = {
  conversations: AdminConversation[];
  providers: ProviderStatus[];
};
export type AdminMessage = {
  id: string;
  sender: Sender;
  text: string;
  outcome: MessageOutcome | null;
  reason: FlagReason | null;
  sources: string[]; // cited chunk ids
  topScore: number | null;
  createdAt: string;
  corrected: boolean;
  audit: "ok" | "suspect" | "unclear" | null;
  auditNote: string | null;
  banked: boolean; // an answer-bank entry was saved from this owner message
  answeredBy: string | null; // any assistant row whose model ran
};
export type AdminFlag = {
  id: string;
  messageId: string;
  reason: FlagReason;
  status: FlagStatus;
  resolution: FlagResolution | null;
  createdAt: string;
  resolvedAt: string | null;
};
// GET /api/admin/conversations/:id
export type AdminThreadResponse = {
  conversation: AdminConversation;
  messages: AdminMessage[];
  flags: AdminFlag[];
};
// POST /api/admin/conversations/:id/reply → 200 AdminThreadResponse
export type AdminReplyRequest = { text: string };
// POST /api/admin/conversations/:id/dismiss and /handback (JSON body {}) → 200 AdminThreadResponse

// Learning loop (Phase 9).
// POST /api/admin/conversations/:id/save-answer → 200 AdminThreadResponse
export type SaveAnswerRequest = { messageId: string; question: string; answer: string };
// POST /api/admin/conversations/:id/correct → 200 AdminThreadResponse. Marks the assistant message
// wrong, adds an owner bubble (no human mode), and by default saves question + text to the bank.
export type CorrectRequest = {
  messageId: string;
  question: string;
  text: string;
  saveToBank: boolean;
};
export type AdminAnswer = {
  id: string;
  question: string;
  answer: string;
  conversationId: string | null;
  createdAt: string;
};
export type AdminCorrection = {
  messageId: string;
  conversationId: string;
  question: string | null;
  wrongAnswer: string;
  cited: string[];
  correctedAt: string;
};
export type Chip = { question: string; topic: string | null };
// GET /api/admin/learning
export type AdminLearningResponse = {
  answers: AdminAnswer[];
  corrections: AdminCorrection[];
  chips: Chip[];
};
// POST /api/admin/answers/:id/retire (JSON {}) → 200 AdminLearningResponse
// PUT /api/admin/chips ChipsRequest → 200 AdminLearningResponse
export type ChipsRequest = { chips: Chip[] };
// GET /api/chips (public) → 200 ChipsResponse, cached 5 minutes; empty list = use the built-in chips
export type ChipsResponse = { chips: Chip[] };

// Analytics: POST /api/event with an EventRequest JSON body → 204. 400 bad_request, 413 too_long,
// 429 rate_limited. The browser ignores the response.
export type EventKind = "pageview" | "chat_start";
export type EventRequest = {
  kind: EventKind;
  sessionId: string; // UUID from sessionStorage
  path: string;
  ref: string | null; // ?ref= tag
  referrer: string | null; // document.referrer; the server keeps the hostname only
};

// GET /api/admin/analytics?days=7|30|90 (default 30). Days are UTC.
export type AnalyticsDay = {
  day: string; // YYYY-MM-DD
  visitors: number; // distinct daily visitor hashes
  sessions: number;
  pageviews: number;
  chats: number; // sessions with a chat_start
  questions: number; // visitor messages
  flags: number; // flags created that day
};
export type AnalyticsCount = { key: string; sessions: number; chats: number };
export type AnalyticsQuestion = { text: string; count: number };
export type AdminAnalyticsResponse = {
  days: number;
  since: string; // ISO start of the window
  totals: { sessions: number; pageviews: number; chats: number; questions: number; flags: number };
  byDay: AnalyticsDay[]; // newest first, only days with any data
  refs: AnalyticsCount[]; // key = ref tag
  referrers: AnalyticsCount[]; // key = hostname
  countries: AnalyticsCount[]; // key = ISO country code
  cities: AnalyticsCount[]; // key = "City, CC"
  topQuestions: AnalyticsQuestion[];
};

// Live updates (WebSocket, hibernating Durable Object). The server sends only LiveEvent JSON; the
// client sends "ping" every 30 s and gets "pong". On "changed", refetch the thread or inbox.
// Visitor: GET /api/thread/live?id=<uuid> (vid cookie; 404 like /api/thread). Admin: GET /api/admin/live.
// Errors before the upgrade: 400, 403, 404, 405, 426 upgrade_required, 429.
export type LiveEvent = { type: "changed" };
