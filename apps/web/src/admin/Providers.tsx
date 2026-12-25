import { useEffect, useState } from "react";
import type { ProviderSetting } from "../contract";
import { adminApi } from "./api";

const limit = (used: number, max: number | null) =>
  `${used.toLocaleString("en-US")} / ${max?.toLocaleString("en-US") ?? "no limit"}`;

function status(p: ProviderSetting): string {
  if (p.missingKey) return `Needs ${p.missingKey}`;
  if (!p.enabled) return "Off";
  return p.paused ? "Paused: at today's limit or cooling down" : "Ready";
}

// Which model answers visitors: tried top to bottom, skipping any that are off, missing a key or paused.
export function Providers({ onError }: { onError(err: unknown): void }) {
  const [providers, setProviders] = useState<ProviderSetting[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    adminApi
      .providers()
      .then((res) => live && setProviders(res.providers))
      .catch((err) => live && onError(err));
    return () => {
      live = false;
    };
  }, [onError]);

  if (!providers) return <p className="adm-an">Loading…</p>;

  const change = (next: ProviderSetting[]) => {
    setProviders(next);
    setSaved(false);
  };
  const move = (i: number, by: -1 | 1) => {
    const next = [...providers];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    change(next);
  };
  const usable = providers.some((p) => p.enabled && !p.missingKey);

  const save = async () => {
    setBusy(true);
    try {
      const res = await adminApi.saveProviders(providers.map(({ id, enabled }) => ({ id, enabled })));
      setProviders(res.providers);
      setSaved(true);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="adm-an">
      <p className="adm-an__note">
        Each question goes to the first provider that is on and ready. If it fails, the next one answers. Changes apply
        to the next question after you save.
      </p>
      <p className="adm-an__note">
        Before turning on a new provider, check that it refuses what it should:{" "}
        <code>npm run chat:eval -- --set redteam --provider &lt;id&gt;</code>. The prompt-injection check and the
        overnight audit always use Groq; this page doesn't change them.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">On</th>
            <th scope="col">Provider</th>
            <th scope="col">Status</th>
            <th scope="col">Order</th>
          </tr>
        </thead>
        <tbody>
          {providers.map((p, i) => (
            <tr key={p.id}>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Use ${p.label}`}
                  checked={p.enabled}
                  onChange={(e) => change(providers.map((q) => (q.id === p.id ? { ...q, enabled: e.target.checked } : q)))}
                />
              </td>
              <td>
                {p.label} {p.paid && <span className="adm-tag">Paid</span>}
                <br />
                <code>{p.id}</code>
              </td>
              <td>
                {status(p)}
                <p className="adm-an__note">
                  Today: {limit(p.requests, p.dailyRequests)} requests, {limit(p.tokens, p.dailyTokens)} tokens
                </p>
              </td>
              <td>
                <button type="button" className="adm-btn" aria-label={`Move ${p.label} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>{" "}
                <button
                  type="button"
                  className="adm-btn"
                  aria-label={`Move ${p.label} down`}
                  disabled={i === providers.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="adm-reply__actions">
        <button type="button" className="adm-btn adm-btn--primary" disabled={busy || !usable} onClick={() => void save()}>
          Save providers
        </button>
        {saved && <span role="status">Saved</span>}
        {!usable && <span role="alert">Turn on at least one provider that has its key.</span>}
      </div>
    </div>
  );
}
