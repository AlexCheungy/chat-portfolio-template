import { useMemo, useRef, useState } from "react";
import { Chips } from "./Chips";
import { Composer } from "./Composer";
import { useSuggested } from "./suggested";
import { Thread } from "./Thread";
import { useChat } from "./use-chat";
import "./messages/AnswerBlock.css";
import "./ChatApp.css";
import { site } from "../site";

// The live assistant inside the page's app frame: suggested questions on the left, the thread on the right.
export function ChatApp() {
  const turnstileEl = useRef<HTMLDivElement>(null);
  const { state, send, retry, stop, markSeen, requestNotify } = useChat(turnstileEl);
  const [draft, setDraft] = useState("");
  const suggested = useSuggested();
  const streaming = state.phase === "streaming";
  const leaveMode = state.mode === "leave_question";

  const asked = useMemo(
    () => new Set(state.messages.flatMap((m) => (m.kind === "visitor" ? [m.text] : []))),
    [state.messages],
  );

  const submit = (text: string) => {
    send(text);
    setDraft("");
    // #ask is exactly one screen with the frame filling it, so landing on its top puts the whole
    // frame on screen and only the thread scrolls while the visitor chats.
    document.getElementById("ask")?.scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  // On failure the composer gets the question back, so nothing the visitor typed is lost.
  const last = state.messages.at(-1);
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  if (last?.kind === "error" && restoredFor !== last.id) {
    setRestoredFor(last.id);
    setDraft((d) => d || last.question);
  }

  return (
    <>
      <div className="app__pane app__pane--list">
        <div className="app__bar">
          <b>Suggested questions</b>
        </div>
        <ul className="app__list">
          {suggested.map(({ question: q, topic }) => (
            <li key={q}>
              <button
                type="button"
                className={asked.has(q) ? "app__q app__q--asked" : "app__q"}
                disabled={streaming || leaveMode}
                onClick={() => submit(q)}
              >
                {q}
                {topic && <span>{topic}</span>}
              </button>
            </li>
          ))}
        </ul>
        <p className="app__note">Each answer cites the reviewed entry it used.</p>
      </div>
      <div className="app__pane app__pane--open">
        <div className="app__bar">
          <b>{site.ownerName}'s assistant</b>
          <span>
            {state.humanMode
              ? `${site.ownerName} is replying in this chat`
              : leaveMode
                ? "Answers are paused"
                : "Answers from reviewed entries"}
          </span>
        </div>
        <div className="chat-app__scroll">
          {state.messages.length === 0 && (
            <div className="chat-app__greeting">
              <p>
                {leaveMode
                  ? `Leave a question below. ${site.ownerName} reads every one and replies in this thread.`
                  : `Hi, I'm ${site.ownerName}'s assistant. I answer from facts ${site.ownerName} has reviewed, and refer the rest to ${site.ownerName}.`}
              </p>
              {!leaveMode && <Chips questions={suggested.map((s) => s.question)} asked={asked} onPick={submit} disabled={streaming} />}
            </div>
          )}
          <Thread state={state} onRetry={retry} onNotify={requestNotify} onSeen={markSeen} />
        </div>
        {/* Turnstile stays invisible unless Cloudflare needs the visitor to click. */}
        <div ref={turnstileEl} className="chat-app__turnstile" />
        <Composer
          draft={draft}
          setDraft={setDraft}
          onSend={() => submit(draft)}
          onStop={stop}
          streaming={streaming}
          leaveMode={leaveMode}
        />
      </div>
    </>
  );
}
