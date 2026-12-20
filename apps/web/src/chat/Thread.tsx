import { useEffect, useRef } from "react";
import type { ChatState } from "./reducer";
import { AnswerBlock } from "./messages/AnswerBlock";
import { ErrorBlock } from "./messages/ErrorBlock";
import { OwnerReply } from "./messages/OwnerReply";
import { ReferralSlip } from "./messages/ReferralSlip";
import { VisitorMessage } from "./messages/VisitorMessage";
import "./Thread.css";
import { site } from "../site";

type Props = {
  state: ChatState;
  onRetry: (question: string) => void;
  onNotify: (id: string, email: string) => void;
  onSeen: (id: string) => void;
};

export function Thread({ state, onRetry, onNotify, onSeen }: Props) {
  const stick = useRef(true);
  const log = useRef<HTMLDivElement>(null);

  // The thread scrolls inside its window pane (the parent box), never the page.
  // Follow new content unless the visitor has scrolled up to read.
  useEffect(() => {
    const box = log.current?.parentElement;
    if (!box) return;
    const onScroll = () => {
      stick.current = box.clientHeight + box.scrollTop >= box.scrollHeight - 80;
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => box.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const box = log.current?.parentElement;
    if (box && stick.current && state.messages.length > 0) box.scrollTo({ top: box.scrollHeight });
  }, [state.messages]);

  // Derived, so the status text changes once per finished message and never per token.
  const last = state.messages.at(-1);
  const announcement =
    last?.kind === "answer" && !last.streaming
      ? "Answer finished"
      : last?.kind === "referral"
        ? `Question sent to ${site.ownerName}`
        : last?.kind === "owner"
          ? `Reply from ${site.ownerName}`
          : "";

  return (
    <>
      <div ref={log} className="thread" role="log" aria-live="polite" aria-relevant="additions" aria-busy={state.phase === "streaming"}>
        {state.messages.map((m) => {
          switch (m.kind) {
            case "visitor":
              return <VisitorMessage key={m.id} text={m.text} />;
            case "answer":
              return <AnswerBlock key={m.id} message={m} />;
            case "referral":
              return <ReferralSlip key={m.id} message={m} onNotify={(email) => onNotify(m.id, email)} />;
            case "owner":
              return <OwnerReply key={m.id} message={m} onSeen={onSeen} />;
            case "error":
              return <ErrorBlock key={m.id} message={m} onRetry={() => onRetry(m.question)} />;
          }
        })}
      </div>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </>
  );
}
