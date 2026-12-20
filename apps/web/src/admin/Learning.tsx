import { useEffect, useState } from "react";
import type { AdminLearningResponse, Chip } from "../contract";
import { adminApi } from "./api";
import { site } from "../site";

const MAX_CHIPS = 7; // LEARNING.chips.max
const kbFiles = (cited: string[]) =>
  [...new Set(cited.filter((id) => !id.startsWith("bank:")).map((id) => `kb/${id.split("#")[0]}.md`))];

// The owner's learning loop: saved answers, recent corrections, and the suggested-question chips.
// Everything is plain text: questions and answers can come from visitors.
export function Learning({ onError }: { onError(err: unknown): void }) {
  const [data, setData] = useState<AdminLearningResponse | null>(null);
  const [chips, setChips] = useState<Chip[]>([]);
  const [top, setTop] = useState<{ text: string; count: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([adminApi.learning(), adminApi.analytics(30)])
      .then(([learning, analytics]) => {
        if (!live) return;
        setData(learning);
        setChips(learning.chips);
        setTop(analytics.topQuestions);
      })
      .catch((err) => live && onError(err));
    return () => {
      live = false;
    };
  }, [onError]);

  const run = async (request: () => Promise<AdminLearningResponse>) => {
    setBusy(true);
    setSaved(false);
    try {
      const next = await request();
      setData(next);
      return next;
    } catch (err) {
      onError(err);
      return null;
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <p className="adm-an">Loading…</p>;

  const update = (i: number, patch: Partial<Chip>) =>
    setChips(chips.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...chips];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setChips(next);
  };
  const has = (q: string) => chips.some((c) => c.question.toLowerCase() === q.toLowerCase());

  return (
    <div className="adm-an adm-learn-page">
      <h2>Answer bank</h2>
      <p className="adm-an__note">
        Saved replies and corrections. The assistant finds them like any knowledge-base passage and cites them as
        "Answer from {site.ownerName}". To edit one, retire it and save a new one.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Question</th>
            <th scope="col">Answer</th>
            <th scope="col">Saved</th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {data.answers.length === 0 && (
            <tr>
              <td colSpan={4}>Nothing saved yet.</td>
            </tr>
          )}
          {data.answers.map((a) => (
            <tr key={a.id}>
              <td>{a.question}</td>
              <td>{a.answer}</td>
              <td>{a.createdAt.slice(0, 10)}</td>
              <td>
                <button
                  type="button"
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => window.confirm("Retire this answer? It stops being used right away.") && void run(() => adminApi.retire(a.id))}
                >
                  Retire
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Recent corrections</h2>
      <p className="adm-an__note">
        A correction fixes future answers through the answer bank. To fix the source, edit the file, then run{" "}
        <code>npm run kb:ingest</code>.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Question</th>
            <th scope="col">Wrong answer</th>
            <th scope="col">Fix the source</th>
          </tr>
        </thead>
        <tbody>
          {data.corrections.length === 0 && (
            <tr>
              <td colSpan={3}>No corrections yet.</td>
            </tr>
          )}
          {data.corrections.map((c) => (
            <tr key={c.messageId}>
              <td>{c.question ?? "—"}</td>
              <td>{c.wrongAnswer}</td>
              <td>
                {kbFiles(c.cited).map((f) => (
                  <div key={f}>{f}</div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Suggested questions</h2>
      <p className="adm-an__note">
        Up to {MAX_CHIPS}. An empty list shows the built-in questions. Visitors see these on the home page.
      </p>
      <ul className="adm-chips">
        {chips.map((c, i) => (
          <li key={i}>
            <label>
              <span className="sr-only">Question {i + 1}</span>
              <input value={c.question} maxLength={120} onChange={(e) => update(i, { question: e.target.value })} />
            </label>
            <label>
              <span className="sr-only">Topic {i + 1}</span>
              <input
                value={c.topic ?? ""}
                maxLength={24}
                placeholder="Topic"
                onChange={(e) => update(i, { topic: e.target.value })}
              />
            </label>
            <button type="button" className="adm-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
              ↑
            </button>
            <button
              type="button"
              className="adm-btn"
              aria-label="Move down"
              disabled={i === chips.length - 1}
              onClick={() => move(i, 1)}
            >
              ↓
            </button>
            <button type="button" className="adm-btn" aria-label="Remove" onClick={() => setChips(chips.filter((_, j) => j !== i))}>
              ✕
            </button>
          </li>
        ))}
      </ul>
      <div className="adm-reply__actions">
        <button
          type="button"
          className="adm-btn adm-btn--primary"
          disabled={busy || chips.some((c) => !c.question.trim())}
          onClick={() =>
            void run(() => adminApi.saveChips(chips.map((c) => ({ question: c.question.trim(), topic: c.topic?.trim() || null })))).then(
              (next) => {
                if (next) {
                  setChips(next.chips);
                  setSaved(true);
                }
              },
            )
          }
        >
          Save suggested questions
        </button>
        {saved && <span role="status">Saved</span>}
      </div>

      <table>
        <caption>Top questions (last 30 days)</caption>
        <tbody>
          {top.length === 0 && (
            <tr>
              <td colSpan={3}>No questions yet.</td>
            </tr>
          )}
          {top.map((q) => (
            <tr key={q.text}>
              <td>{q.text}</td>
              <td className="num">{q.count}</td>
              <td>
                <button
                  type="button"
                  className="adm-btn"
                  disabled={chips.length >= MAX_CHIPS || has(q.text) || q.text.length > 120}
                  onClick={() => setChips([...chips, { question: q.text, topic: null }])}
                >
                  Add
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
