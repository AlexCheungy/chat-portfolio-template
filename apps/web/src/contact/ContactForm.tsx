// The footer contact form. Messages are emailed to the owner, not stored. The hidden "website" field is a
// honeypot: people never see it, form-filling bots do, and the server quietly drops what they send.
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { ContactErrorCode } from "../contract";
import { site } from "../site";
import { mountTurnstile, type TurnstileHandle } from "../chat/turnstile";
import { sendContact } from "./send";
import "./ContactForm.css";

type Status = { kind: "idle" | "sending" | "sent" } | { kind: "error"; code: ContactErrorCode };

const MAX_MESSAGE = 2000;

function errorText(code: ContactErrorCode): string {
  if (code === "rate_limited") return "Too many messages. Try again in a minute.";
  if (code === "verification_failed") return "Couldn't verify you're a person. Try again.";
  return site.email ? `Couldn't send. Email ${site.ownerName} directly at ${site.email}.` : "Couldn't send. Try again later.";
}

export function ContactForm() {
  const id = useId();
  const turnstileEl = useRef<HTMLDivElement>(null);
  const turnstile = useRef<TurnstileHandle | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  useEffect(() => {
    const el = turnstileEl.current;
    if (!el) return;
    const handle = mountTurnstile(el, site.turnstileSiteKey);
    turnstile.current = handle;
    return () => {
      handle.remove(); // StrictMode mounts twice in dev
      turnstile.current = null;
    };
  }, []);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "");
    setStatus({ kind: "sending" });
    const turnstileToken = (await turnstile.current?.take()) ?? "";
    const result = await sendContact({
      name: field("name").trim() || undefined,
      email: field("email").trim(),
      message: field("message").trim(),
      turnstileToken,
      website: field("website"),
    });
    if (result === "sent") {
      form.reset();
      setStatus({ kind: "sent" });
    } else {
      setStatus({ kind: "error", code: result });
    }
  };

  const sending = status.kind === "sending";
  return (
    <form className="contact-form" onSubmit={submit} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Send a message</h3>
      <div className="contact-form__row">
        <label htmlFor={`${id}-name`}>
          Name <span className="contact-form__optional">(optional)</span>
        </label>
        <input id={`${id}-name`} name="name" autoComplete="name" maxLength={100} disabled={sending} />
      </div>
      <div className="contact-form__row">
        <label htmlFor={`${id}-email`}>Email</label>
        <input id={`${id}-email`} name="email" type="email" required autoComplete="email" maxLength={254} disabled={sending} />
      </div>
      <div className="contact-form__row">
        <label htmlFor={`${id}-message`}>Message</label>
        <textarea id={`${id}-message`} name="message" required rows={4} maxLength={MAX_MESSAGE} disabled={sending} />
      </div>
      <div className="contact-form__trap" aria-hidden="true">
        <label htmlFor={`${id}-website`}>Website</label>
        <input id={`${id}-website`} name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <div ref={turnstileEl} />
      <div className="contact-form__foot">
        <button type="submit" disabled={sending}>
          {sending ? "Sending…" : "Send"}
        </button>
        <p className="contact-form__status" role="status">
          {status.kind === "sent"
            ? `Sent. ${site.ownerName} usually replies within ${site.replyWithinDays} days.`
            : status.kind === "error"
              ? errorText(status.code)
              : ""}
        </p>
      </div>
    </form>
  );
}
