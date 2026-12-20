import type { Message } from "../reducer";
import "./ErrorBlock.css";

const WORDS: Record<Extract<Message, { kind: "error" }>["error"], string> = {
  unavailable: "The assistant is unavailable right now. Your question was not answered.",
  rate_limited: "Too many questions in a short time. Wait a minute, then retry.",
  too_long: "That question is too long. Shorten it to 500 characters or fewer.",
  bad_request: "That question could not be read. Rephrase it and try again.",
  verification_failed: "The site couldn't confirm a person is asking. Retry; if it keeps failing, reload the page.",
  unreachable: "The server could not be reached. Check the connection, then retry.",
};

export function ErrorBlock({ message, onRetry }: { message: Extract<Message, { kind: "error" }>; onRetry: () => void }) {
  return (
    <div className="error-block" role="alert">
      <span className="error-block__label">NOT ANSWERED</span>
      <p>{WORDS[message.error]}</p>
      <button type="button" className="error-block__retry" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}
