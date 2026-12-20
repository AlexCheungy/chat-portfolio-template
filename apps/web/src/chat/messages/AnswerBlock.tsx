import { Markdown } from "../Markdown";
import type { Message } from "../reducer";
import { CallNumber } from "./CallNumber";
import "./AnswerBlock.css";
import { site } from "../../site";

type Answer = Extract<Message, { kind: "answer" }>;

export function AnswerBlock({ message }: { message: Answer }) {
  const sourceUrls = message.sources.map((s) => s.source).filter((s) => s.startsWith("https://"));
  return (
    <article className="answer-block" aria-label="Answer">
      <div className="answer-block__body">
        {message.text ? (
          <Markdown text={message.text} sourceUrls={sourceUrls} />
        ) : (
          <p className="answer-block__wait">Searching the catalogue…</p>
        )}
      </div>
      {message.corrected && <p className="answer-block__corrected">{site.ownerName} corrected this answer below.</p>}
      {message.sources.length > 0 && (
        <ul className="answer-block__sources" aria-label="Sources">
          {message.sources.map((s) => (
            <CallNumber key={s.chunkId} source={s} />
          ))}
        </ul>
      )}
      {message.answeredBy && <p className="answer-block__by">Answered by {message.answeredBy}</p>}
    </article>
  );
}
