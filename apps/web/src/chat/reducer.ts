import type { ChatErrorCode, ChatEvent, ChatSource, FlagReason } from "../contract";

export type NotifyState = "idle" | "sending" | "done";
export type ErrorCode = ChatErrorCode | "unreachable";

export type Message =
  | { kind: "visitor"; id: string; text: string }
  | { kind: "answer"; id: string; text: string; sources: ChatSource[]; streaming: boolean; corrected?: boolean; answeredBy?: string | null }
  | { kind: "referral"; id: string; reason: FlagReason; replyWithinDays: number; notify: NotifyState }
  | { kind: "owner"; id: string; text: string; seen: boolean }
  | { kind: "error"; id: string; error: ErrorCode; question: string };

export type ChatState = {
  threadId: string | null;
  messages: Message[];
  phase: "idle" | "streaming";
  mode: "normal" | "leave_question";
  seq: number;
  humanMode: boolean; // the owner is replying in this thread; the assistant stays out of it
};

export type Action =
  | { type: "send"; question: string }
  | { type: "event"; event: ChatEvent }
  | { type: "failed"; error: ErrorCode }
  | { type: "stopped" }
  | { type: "retry" }
  | { type: "markSeen"; id: string }
  | { type: "notify"; id: string; state: NotifyState }
  | { type: "seed"; messages: Message[] }
  | { type: "restore"; threadId: string; humanMode: boolean; messages: Message[] }
  | { type: "poll"; humanMode: boolean; messages: Message[] };

export const initialState = (mode: ChatState["mode"] = "normal"): ChatState => ({
  threadId: null,
  messages: [],
  phase: "idle",
  mode,
  seq: 0,
  humanMode: false,
});

const lastStreamingAnswer = (messages: Message[]) => {
  const last = messages.at(-1);
  return last?.kind === "answer" && last.streaming ? last : null;
};

const replaceLast = (messages: Message[], next: Message | null) =>
  next ? [...messages.slice(0, -1), next] : messages.slice(0, -1);

const newAnswer = (id: string): Message => ({ kind: "answer", id, text: "", sources: [], streaming: true });

export function reducer(state: ChatState, action: Action): ChatState {
  switch (action.type) {
    case "send": {
      // Leave-a-question mode still asks the server: it saves the question and refers it to the owner.
      const visitor: Message = { kind: "visitor", id: `m${state.seq}`, text: action.question };
      return {
        ...state,
        phase: "streaming",
        messages: [...state.messages, visitor, newAnswer(`m${state.seq + 1}`)],
        seq: state.seq + 2,
      };
    }
    case "retry": {
      const last = state.messages.at(-1);
      if (last?.kind !== "error") return state;
      return {
        ...state,
        phase: "streaming",
        messages: [...state.messages.slice(0, -1), newAnswer(`m${state.seq}`)],
        seq: state.seq + 1,
      };
    }
    case "event": {
      const e = action.event;
      const current = lastStreamingAnswer(state.messages);
      switch (e.type) {
        case "thread":
          return { ...state, threadId: e.threadId };
        case "token":
          return current
            ? { ...state, mode: "normal", messages: replaceLast(state.messages, { ...current, text: current.text + e.text }) }
            : state;
        case "sources":
          return current ? { ...state, messages: replaceLast(state.messages, { ...current, sources: e.sources }) } : state;
        case "referred": {
          const referral: Message = {
            kind: "referral",
            id: current?.id ?? `m${state.seq}`,
            reason: e.reason,
            replyWithinDays: e.replyWithinDays,
            notify: "idle",
          };
          // The in-progress answer becomes the referral, so no empty answer is left behind.
          // An exhausted budget switches the UI to leave-a-question mode until the next real answer.
          return {
            ...state,
            mode: e.reason === "budget_exhausted" ? "leave_question" : state.mode,
            humanMode: state.humanMode || e.reason === "follow_up",
            messages: current ? replaceLast(state.messages, referral) : [...state.messages, referral],
            seq: state.seq + (current ? 0 : 1),
          };
        }
        case "done":
          return {
            ...state,
            phase: "idle",
            messages: current ? replaceLast(state.messages, { ...current, streaming: false, answeredBy: e.answeredBy }) : state.messages,
          };
        case "error":
          return failWith(state, e.error);
      }
      return state;
    }
    case "failed":
      return failWith(state, action.error);
    case "stopped": {
      // Stop keeps whatever has streamed so far; an answer with no text is dropped.
      const current = lastStreamingAnswer(state.messages);
      const messages = !current ? state.messages : current.text ? replaceLast(state.messages, { ...current, streaming: false }) : replaceLast(state.messages, null);
      return { ...state, phase: "idle", messages };
    }
    case "markSeen":
      return {
        ...state,
        messages: state.messages.map((m) => (m.kind === "owner" && m.id === action.id ? { ...m, seen: true } : m)),
      };
    case "notify":
      return {
        ...state,
        messages: state.messages.map((m) => (m.kind === "referral" && m.id === action.id ? { ...m, notify: action.state } : m)),
      };
    case "seed":
      return { ...state, messages: action.messages, seq: action.messages.length };
    case "restore":
      // The saved thread arrives async; if the visitor has already started typing a new one, keep theirs.
      if (state.messages.length) return state;
      return {
        ...state,
        threadId: action.threadId,
        humanMode: action.humanMode,
        messages: action.messages,
        seq: action.messages.length,
        phase: "idle",
      };
    case "poll":
      // A poll never lands mid-answer; the next one picks the reply up.
      if (state.phase === "streaming") return state;
      return {
        ...state,
        humanMode: action.humanMode,
        // Two overlapping polls could carry the same reply; keep one.
        messages: [...state.messages, ...action.messages.filter((m) => !state.messages.some((s) => s.id === m.id))],
      };
  }
}

// The failed turn's question is kept on the error message so Retry can resend it.
function failWith(state: ChatState, error: ErrorCode): ChatState {
  const lastVisitor = [...state.messages].reverse().find((m) => m.kind === "visitor");
  const question = lastVisitor?.kind === "visitor" ? lastVisitor.text : "";
  const current = lastStreamingAnswer(state.messages);
  const err: Message = { kind: "error", id: current?.id ?? `m${state.seq}`, error, question };
  return {
    ...state,
    phase: "idle",
    messages: current ? replaceLast(state.messages, err) : [...state.messages, err],
    seq: state.seq + (current ? 0 : 1),
  };
}
