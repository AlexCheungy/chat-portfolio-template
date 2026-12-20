import { CHAT } from "../chat/config";

// Learning loop limits (Phase 9). See the Phase 9 plan, Decisions.
export const LEARNING = {
  maxQuestionChars: 500, // = CHAT.maxQuestionChars
  maxAnswerChars: 2000, // = CHAT.maxAnswerChars: a bank answer is a passage, keep it answer-sized
  bankTitle: `Answer from ${CHAT.ownerName}`,
  bankSource: "owner-verified",
  listLimit: 200, // shortcut: no paging in the Learning view; add a cursor past this
  correctionsLimit: 50,
  chips: { max: 7, maxQuestionChars: 120, maxTopicChars: 24, cacheSeconds: 300 },
  audit: {
    model: "openai/gpt-oss-20b", // likely its own Groq bucket; tokens still count against CHAT.dailyTokenBudget
    lookbackDays: 3,
    maxPerRun: 10,
    maxTokensPerRun: 25_000, // fits the 50K between CHAT.dailyTokenBudget and Groq's 200K
    gapMs: 20_000, // Groq free: 8K tokens and 10 requests a minute; one check ≈ 2-3K tokens
    noteMaxChars: 200,
  },
} as const;
