import "./Chips.css";

export function Chips({
  questions,
  asked,
  onPick,
  disabled,
}: {
  questions: string[];
  asked: Set<string>;
  onPick: (q: string) => void;
  disabled: boolean;
}) {
  return (
    <ul className="chips" aria-label="Suggested questions">
      {questions.map((q) => (
        <li key={q}>
          <button
            type="button"
            className={asked.has(q) ? "btn btn--secondary chips__chip chips__chip--asked" : "btn btn--secondary chips__chip"}
            disabled={disabled}
            onClick={() => onPick(q)}
          >
            {q}
          </button>
        </li>
      ))}
    </ul>
  );
}
