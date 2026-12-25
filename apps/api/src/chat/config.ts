// Chat limits and the model in one place. Provisional numbers; see the Phase 4 plan, Key Decisions.
export type ProviderSpec = {
  id: string;
  kind: "openai" | "anthropic" | "workers-ai";
  providerLabel: string;
  modelLabel: string;
  url: string | null;
  model: string;
  keyName: string | null; // the secret's name in env
  enabled: boolean; // the default, until the owner saves an order in the admin Providers page
  paid?: true; // billed per token: the daily limits below are your spending cap
  dailyRequests: number | null;
  dailyTokens: number | null;
  extraBody?: Record<string, unknown>;
};

export const CHAT = {
  // TODO: your first name as visitors should read it ("Ask about Pat's work"). Match site.ownerName in apps/web/src/site.ts.
  ownerName: "Pat",
  // TODO: your domain, the same as SITE_URL in wrangler.jsonc; answers may link here.
  siteHost: "example.com",
  replyWithinDays: 2, // the front end's site.replyWithinDays says the same
  maxBodyBytes: 4096,
  maxQuestionChars: 500, // the front end's error copy says 500
  maxTurnstileTokenChars: 2048,
  maxAnswerChars: 2000, // ~200 words, with room to finish the sentence
  controlMaxChars: 60, // a control line longer than this is malformed
  historyMessages: 6,
  historyCharsPerMessage: 300,
  followUpMaxWords: 6, // shorter questions are embedded together with the previous one
  visitorPerMinute: 8,
  visitorPerDay: 40,
  dailyTokenBudget: 150_000, // the auditor's check; the chat's own cap is CHAT.providers[].dailyTokens
  maxRetryAfterSec: 3,
  cookieMaxAgeSec: 60 * 60 * 24 * 180,
  maxOwnerReplyChars: 4000,
  maxAdminBodyBytes: 16_384,
  flagExpiryDays: 14, // unanswered flags close after this; the visitor was promised 2 days
  adminInboxLimit: 100, // shortcut: no paging; add a cursor if the inbox passes this
  llm: {
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-120b",
    temperature: 0.2,
    maxOutputTokens: 1000, // includes the model's hidden reasoning; ~200-word answers need the room
  },
  // Phase 12: tried in order. A link runs only when enabled AND its secret is set (Workers AI needs none).
  // Order and `enabled` are defaults: the admin Providers page overrides both (src/llm/settings.ts).
  // `enabled` stays false until `npm run chat:eval -- --provider <id>` passes redteam and must_defer.
  // Daily limits sit ~10% under each provider's free cap; free tiers move, so re-check the consoles.
  // The last default link must stay Workers AI (test/providers.test.ts).
  providers: [
    {
      id: "groq",
      kind: "openai",
      providerLabel: "Groq",
      modelLabel: "GPT-OSS 120B",
      url: "https://api.groq.com/openai/v1/chat/completions",
      model: "openai/gpt-oss-120b",
      keyName: "GROQ_API_KEY",
      enabled: true,
      dailyRequests: 90,
      dailyTokens: 150_000, // 75% of Groq's free 200K tokens a day (was dailyTokenBudget's job)
    },
    // Same key, separate per-model bucket. Leaves ~20 requests and ~50K tokens for the overnight auditor.
    {
      id: "groq-20b",
      kind: "openai",
      providerLabel: "Groq",
      modelLabel: "GPT-OSS 20B",
      url: "https://api.groq.com/openai/v1/chat/completions",
      model: "openai/gpt-oss-20b",
      keyName: "GROQ_API_KEY",
      enabled: false,
      dailyRequests: 80,
      dailyTokens: 150_000,
    },
    // Preview model: may vanish at short notice (a 404 just moves the chain on).
    {
      id: "groq-qwen",
      kind: "openai",
      providerLabel: "Groq",
      modelLabel: "Qwen3.8 27B",
      url: "https://api.groq.com/openai/v1/chat/completions",
      model: "qwen/qwen3.8-27b",
      keyName: "GROQ_API_KEY",
      enabled: false,
      dailyRequests: 90,
      dailyTokens: 150_000,
      extraBody: { reasoning_format: "hidden" }, // Qwen thinks out loud otherwise, which would break the control line
    },
    {
      id: "openrouter",
      kind: "openai",
      providerLabel: "OpenRouter",
      modelLabel: "GPT-OSS 120B",
      url: "https://openrouter.ai/api/v1/chat/completions",
      model: "openai/gpt-oss-120b:free",
      keyName: "OPENROUTER_API_KEY",
      enabled: false,
      dailyRequests: 45, // free: 50 a day; failed calls count too
      dailyTokens: null,
      // deny: skip endpoints that may train on or log inputs; none left means a 404, so the chain moves on
      extraBody: {
        provider: { data_collection: "deny" },
        reasoning: { effort: "low", exclude: true },
      },
    },
    // Paid links. At 1M tokens a day neither can cost more than $0.50 a day (all output, $0.50/M).
    // The counts are advisory, so also set a monthly spend limit in the provider's console.
    {
      id: "anthropic",
      kind: "anthropic",
      providerLabel: "Anthropic",
      modelLabel: "Claude Haiku 5.5",
      url: "https://api.anthropic.com/v1/messages",
      model: "claude-haiku-5-5", // $0.10 in / $0.50 out per 1M tokens (2026-12-24)
      keyName: "ANTHROPIC_API_KEY",
      enabled: false,
      paid: true,
      dailyRequests: 300,
      dailyTokens: 1_000_000,
      extraBody: { output_config: { effort: "low" } },
    },
    {
      id: "openai",
      kind: "openai",
      providerLabel: "OpenAI",
      modelLabel: "GPT-6 Luna",
      url: "https://api.openai.com/v1/chat/completions",
      model: "gpt-6-luna", // $0.10 in / $0.50 out per 1M tokens (2026-12-24)
      keyName: "OPENAI_API_KEY",
      enabled: false,
      paid: true,
      dailyRequests: 300,
      dailyTokens: 1_000_000,
      // GPT-6 rejects `temperature` at any other effort. store: false keeps visitors' text out of OpenAI's logs page.
      extraBody: { reasoning_effort: "none", store: false },
    },
    {
      id: "workers-ai",
      kind: "workers-ai",
      providerLabel: "Workers AI",
      modelLabel: "Llama 3.3 70B",
      url: null,
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      keyName: null,
      enabled: true,
      dailyRequests: 60, // ~70 turns in the free 10K neurons
      dailyTokens: null,
    },
  ] as readonly ProviderSpec[],
  chain: { cooldownSec: 60 }, // a 429 without retry-after pauses that provider this long
  trickCheck: {
    model: "meta-llama/llama-prompt-guard-2-86m",
    threshold: 0.9, // scores are bimodal (>0.99 or <0.002 on the 2026-12-09 probe); re-check in chat:eval
    timeoutMs: 800, // the first ANSWER token takes ~400 ms; past this the turn goes on without the check
  },
  fallback: {
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", // Workers AI; ~130 neurons a turn, ~70 turns in the free 10K/day
    maxOutputTokens: 500, // no hidden reasoning on Llama, so ~200-word answers fit
    alertAfterFailures: 3, // a day's 3rd provider failure emails the owner, once
  },
} as const;

/** Source-chip strength. shortcut: fixed cut-offs from the fixture eval; re-tune with the real knowledge base. */
export const matchLevel = (score: number): 1 | 2 | 3 => (score >= 0.6 ? 3 : score >= 0.5 ? 2 : 1);

export const offTopicReply = (name: string) =>
  `I only answer questions about ${name}'s work and background. Try a suggested question, or ask about a role, a project or a skill.`;
