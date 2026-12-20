import { useState, type FormEvent, type KeyboardEvent } from "react";
import type { AdminMessage, AdminThreadResponse, CorrectRequest, SaveAnswerRequest } from "../contract";
import { REASON_LABEL } from "./format";
import { site } from "../site";

const MAX_REPLY = 4000; // the back end's CHAT.maxOwnerReplyChars
const MAX_QUESTION = 500; // LEARNING.maxQuestionChars
const MAX_ANSWER = 2000; // LEARNING.maxAnswerChars

type Props = {
  thread: AdminThreadResponse;
  busy: boolean;
  error: string | null;
  onReply: (text: string) => Promise<boolean>;
  onSaveAnswer: (body: SaveAnswerRequest) => Promise<boolean>;
  onCorrect: (body: CorrectRequest) => Promise<boolean>;
  onDismiss: () => void;
  onHandBack: () => void;
};

type Learn = {
  question: string; // the visitor message before this one, to prefill the form
  busy: boolean;
  onSaveAnswer: Props["onSaveAnswer"];
  onCorrect: Props["onCorrect"];
};

// Save an owner reply to the answer bank, or mark an assistant answer wrong and correct it.
function LearnForm({
  m,
  learn,
  onClose,
}: {
  m: AdminMessage;
  learn: Learn;
  onClose: () => void;
}) {
  const correcting = m.sender === "assistant";
  const [question, setQuestion] = useState(learn.question);
  const [text, setText] = useState(correcting ? "" : m.text);
  const [saveToBank, setSaveToBank] = useState(true);
  const ready = question.trim() && text.trim() && !learn.busy;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const ok = correcting
      ? await learn.onCorrect({ messageId: m.id, question, text, saveToBank })
      : await learn.onSaveAnswer({ messageId: m.id, question, answer: text });
    if (ok) onClose();
  };
  const id = `adm-learn-${m.id}`;
  return (
    <form className="adm-learn" onSubmit={submit}>
      <label htmlFor={`${id}-q`}>Question</label>
      <textarea id={`${id}-q`} rows={2} maxLength={MAX_QUESTION} value={question} onChange={(e) => setQuestion(e.target.value)} />
      <label htmlFor={`${id}-a`}>{correcting ? "Correction" : "Answer"}</label>
      <textarea
        id={`${id}-a`}
        rows={4}
        maxLength={correcting && !saveToBank ? MAX_REPLY : MAX_ANSWER}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {correcting ? (
        <label className="adm-learn__check">
          <input type="checkbox" checked={saveToBank} onChange={(e) => setSaveToBank(e.target.checked)} /> Save to answer
          bank
        </label>
      ) : (
        <p className="adm-reply__help">Visitors may see this answer. Remove anything specific to this visitor.</p>
      )}
      <div className="adm-reply__actions">
        <button type="submit" className="adm-btn adm-btn--primary" disabled={!ready}>
          {correcting ? "Send correction" : "Save"}
        </button>
        <button type="button" className="adm-btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// Visitor text is attacker-controlled: everything renders as plain React text, never HTML or markdown.
function Message({ m, learn }: { m: AdminMessage; learn: Learn }) {
  const [open, setOpen] = useState(false);
  if (m.sender === "visitor") {
    return (
      <article className="adm-msg adm-msg--visitor">
        <span className="adm-msg__label">VISITOR</span>
        <p>{m.text}</p>
      </article>
    );
  }
  if (m.sender === "owner") {
    return (
      <article className="adm-msg adm-msg--owner">
        <span className="adm-msg__label">REPLY FROM {site.ownerName.toUpperCase()}</span>
        <p>{m.text}</p>
        {m.banked ? (
          <p className="adm-msg__sources">Saved to answer bank</p>
        ) : open ? (
          <LearnForm m={m} learn={learn} onClose={() => setOpen(false)} />
        ) : (
          <button type="button" className="adm-btn" onClick={() => setOpen(true)}>
            Save to answer bank
          </button>
        )}
      </article>
    );
  }
  const detail = [
    m.outcome ?? "unknown",
    m.reason && (REASON_LABEL[m.reason] ?? m.reason),
    m.topScore !== null && `score ${m.topScore.toFixed(2)}`,
    m.audit && `audit ${m.audit}`,
    m.corrected && "CORRECTED",
    m.answeredBy,
  ].filter(Boolean);
  return (
    <article className="adm-msg adm-msg--assistant">
      <span className="adm-msg__label">ASSISTANT · {detail.join(" · ")}</span>
      {m.text && <p>{m.text}</p>}
      {m.sources.length > 0 && <p className="adm-msg__sources">Cited: {m.sources.join(", ")}</p>}
      {m.auditNote && <p className="adm-msg__sources">Audit note: {m.auditNote}</p>}
      {m.outcome === "answered" && !m.corrected &&
        (open ? (
          <LearnForm m={m} learn={learn} onClose={() => setOpen(false)} />
        ) : (
          <button type="button" className="adm-btn" onClick={() => setOpen(true)}>
            Mark wrong
          </button>
        ))}
    </article>
  );
}

export function ThreadView({ thread, busy, error, onReply, onSaveAnswer, onCorrect, onDismiss, onHandBack }: Props) {
  const [draft, setDraft] = useState("");
  const { conversation, messages, flags } = thread;
  const open = flags.filter((f) => f.status === "open");

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!draft.trim() || busy) return;
    if (await onReply(draft)) setDraft("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit();
  };

  return (
    <section className="adm-thread" aria-label="Thread">
      <header className="adm-thread__head">
        <p>
          {open.length > 0
            ? `${open.length} open ${open.length === 1 ? "flag" : "flags"}: ${[...new Set(open.map((f) => REASON_LABEL[f.reason] ?? f.reason))].join(", ")}`
            : "No open flags"}
          {conversation.humanMode && " · Human mode: the assistant is staying out of this thread"}
        </p>
      </header>
      <div className="adm-thread__messages">
        {messages.map((m, i) => (
          <Message
            key={m.id}
            m={m}
            learn={{
              question: messages.slice(0, i).findLast((p) => p.sender === "visitor")?.text.slice(0, MAX_QUESTION) ?? "",
              busy,
              onSaveAnswer,
              onCorrect,
            }}
          />
        ))}
      </div>
      <form className="adm-reply" onSubmit={submit}>
        <label htmlFor="adm-reply-text">Reply in the visitor's thread</label>
        <textarea
          id="adm-reply-text"
          value={draft}
          maxLength={MAX_REPLY}
          rows={4}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          disabled={busy}
        />
        <p className="adm-reply__help">Plain text. Ctrl+Enter sends. The visitor sees it within about 10 seconds.</p>
        {error && (
          <p className="adm-error" role="alert">
            {error}
          </p>
        )}
        <div className="adm-reply__actions">
          <button type="submit" className="adm-btn adm-btn--primary" disabled={busy || !draft.trim()}>
            Send
          </button>
          {open.length > 0 && (
            <button type="button" className="adm-btn" disabled={busy} onClick={onDismiss}>
              Dismiss flag
            </button>
          )}
          {conversation.humanMode && (
            <button type="button" className="adm-btn" disabled={busy} onClick={onHandBack}>
              Hand back to assistant
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
