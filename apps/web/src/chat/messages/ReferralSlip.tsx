import { useId, type FormEvent } from "react";
import type { FlagReason } from "../../contract";
import { site } from "../../site";
import type { Message } from "../reducer";
import "./ReferralSlip.css";

const SENTENCE: Record<FlagReason, string> = {
  sensitive_topic: `This is a topic ${site.ownerName} answers personally, so the assistant did not try. The question has been passed to ${site.ownerName}.`,
  no_match: `The reviewed knowledge base has nothing on this yet, so the assistant did not guess. The question has been passed to ${site.ownerName}.`,
  no_valid_citations: `The assistant could not back an answer with a reviewed source. The question has been passed to ${site.ownerName}.`,
  asked_for_human: `You asked for ${site.ownerName}, so the question has been passed on.`,
  trick_attempt: `The assistant can't answer that here. The question has been passed to ${site.ownerName}.`,
  budget_exhausted: `Answers are paused for now. Your question went straight to ${site.ownerName}.`,
  audit_suspect: `The question has been passed to ${site.ownerName}.`, // never shown: audits flag answers the visitor already got
  follow_up: `${site.ownerName} is answering in this conversation, so the assistant stays out of it. Your message went straight to ${site.ownerName}.`,
};

type Referral = Extract<Message, { kind: "referral" }>;

export function ReferralSlip({ message, onNotify }: { message: Referral; onNotify: (email: string) => void }) {
  const inputId = useId();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get("email");
    if (typeof email === "string" && email) onNotify(email);
  };
  return (
    <section className="referral-slip" aria-label={`Referred to ${site.ownerName}`}>
      <div className="referral-slip__head">
        <span className="referral-slip__label">REFERRED TO {site.ownerName.toUpperCase()}</span>
        <span className="referral-slip__stamp">DUE ≤ {message.replyWithinDays} DAYS</span>
      </div>
      <p>{SENTENCE[message.reason]}</p>
      {!site.notifyEnabled ? null : message.notify === "done" ? (
        <p className="referral-slip__done" role="status">
          We'll email you.
        </p>
      ) : (
        <form className="referral-slip__form" onSubmit={submit}>
          <label htmlFor={inputId}>Email me when {site.ownerName} replies</label>
          <div className="referral-slip__row">
            <input id={inputId} name="email" type="email" required autoComplete="email" disabled={message.notify === "sending"} />
            <button type="submit" disabled={message.notify === "sending"}>
              {message.notify === "sending" ? "Sending…" : "Notify me"}
            </button>
          </div>
          <p className="referral-slip__help">Used only for this. Deleted after {site.emailRetentionDays} days.</p>
        </form>
      )}
    </section>
  );
}
