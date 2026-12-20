import type { KeyboardEvent } from "react";
import "./Composer.css";
import { site } from "../site";

type Props = {
  draft: string;
  setDraft: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  leaveMode: boolean;
};

export const MAX_LENGTH = 500;

export function Composer({ draft, setDraft, onSend, onStop, streaming, leaveMode }: Props) {
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSend();
    }
  };
  return (
    <form
      className={leaveMode ? "composer composer--leave" : "composer"}
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
    >
      <p className="composer__note" id="composer-note">
        {leaveMode
          ? `Answers are paused. Your question goes straight to ${site.ownerName}, who replies in this thread.`
          : `Hard questions go to ${site.ownerName}. ${site.ownerName}'s replies appear in pink.`}
      </p>
      <label className="composer__label" htmlFor="question-box">
        {leaveMode ? `Question for ${site.ownerName}` : `Your question about ${site.ownerName}'s work`}
      </label>
      <div className="composer__row">
        <textarea
          id="question-box"
          className="composer__input"
          rows={2}
          maxLength={MAX_LENGTH}
          aria-describedby="composer-note"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {streaming ? (
          <button type="button" className="btn btn--secondary composer__button" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button type="submit" className="btn btn--primary composer__button" disabled={!draft.trim()}>
            {leaveMode ? `Send to ${site.ownerName}` : "Ask"}
          </button>
        )}
      </div>
      <p className="composer__count composer__count--left">
        Conversations are saved and read by {site.ownerName}. <a href="/privacy/">Privacy</a>
      </p>
      {draft.length >= 400 && (
        <p className="composer__count">
          {draft.length} / {MAX_LENGTH}
        </p>
      )}
    </form>
  );
}
